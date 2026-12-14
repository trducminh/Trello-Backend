import { Router, type Request, type Response } from 'express';
import { cookieName, env } from '../../config/env.js';
import { AppError, noContent, ok } from '../../lib/http.js';
import { auditAs, auditSuccess } from '../../middlewares/audit.js';
import { bearerToken, currentUserId, requireAuth } from '../../middlewares/auth.js';
import { authIpLimiter } from '../../middlewares/rateLimit.js';
import {
  changePasswordSchema,
  forgotSchema,
  loginSchema,
  registerSchema,
  resetSchema,
  tokenQuerySchema,
} from './auth.schema.js';
import { authService, type ClientMeta, type SessionResult } from './auth.service.js';

const cookieOptions = {
  httpOnly: true,
  secure: env.COOKIE_SECURE,
  sameSite: 'lax' as const,
  path: '/api/auth',
};

const meta = (req: Request): ClientMeta => ({ ip: req.ip, userAgent: req.get('user-agent') });

const readCookie = (req: Request): string | undefined => req.cookies?.[cookieName];

function sendSession(res: Response, s: SessionResult) {
  res.cookie(cookieName, s.refreshToken, { ...cookieOptions, maxAge: env.REFRESH_TOKEN_TTL_SEC * 1000 });
  ok(res, { accessToken: s.accessToken, user: s.user });
}

const clearCookie = (res: Response) => res.clearCookie(cookieName, cookieOptions);

export const authRouter = Router();

authRouter.post('/register', authIpLimiter, auditAs('user.registered', 'USER', { target: false }), async (req, res) => {
  const { userId, message } = await authService.register(registerSchema.parse(req.body));
  if (userId) await auditSuccess(req, { entityId: userId, actorId: userId });
  ok(res, { message }, 201);
});

authRouter.get('/verify', authIpLimiter, async (req, res) => {
  const { token } = tokenQuerySchema.parse(req.query);
  ok(res, await authService.verifyEmail(token));
});

authRouter.post('/login', authIpLimiter, auditAs('auth.login', 'USER', { target: false }), async (req, res) => {
  const input = loginSchema.parse(req.body);
  req.audit!.actorEmail = input.email;
  const session = await authService.login(input, meta(req));
  await auditSuccess(req, { entityId: session.user.id });
  sendSession(res, session);
});

authRouter.post('/renew', async (req, res) => {
  try {
    sendSession(res, await authService.renew(readCookie(req), meta(req)));
  } catch (err) {
    // Keep the cookie on a lost rotation race: the browser already holds the sibling's fresh cookie.
    const retry = err instanceof AppError && (err.details as { retry?: boolean } | undefined)?.retry;
    if (!retry) clearCookie(res);
    throw err;
  }
});

authRouter.post('/logout', auditAs('auth.logout', 'USER', { target: false }), async (req, res) => {
  const userId = await authService.logout(bearerToken(req), readCookie(req));
  if (userId) await auditSuccess(req, { entityId: userId, actorId: userId });
  clearCookie(res);
  noContent(res);
});

authRouter.post('/forgot-password', authIpLimiter, async (req, res) => {
  ok(res, await authService.forgotPassword(forgotSchema.parse(req.body).email));
});

authRouter.post('/reset-password', authIpLimiter, auditAs('auth.password_reset', 'USER', { target: false }), async (req, res) => {
  const { token, newPassword } = resetSchema.parse(req.body);
  const { userId, message } = await authService.resetPassword(token, newPassword);
  await auditSuccess(req, { entityId: userId, actorId: userId });
  ok(res, { message });
});

authRouter.post('/change-password', requireAuth, authIpLimiter, auditAs('auth.password_changed', 'USER', { target: false }), async (req, res) => {
  const session = await authService.changePassword(currentUserId(req), changePasswordSchema.parse(req.body), meta(req));
  await auditSuccess(req, { entityId: session.user.id });
  sendSession(res, session);
});
