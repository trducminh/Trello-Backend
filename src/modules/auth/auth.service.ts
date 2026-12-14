import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { User } from '@prisma/client';
import { env } from '../../config/env.js';
import { toUser } from '../../lib/dto.js';
import { AppError } from '../../lib/http.js';
import { signAccessToken, verifyAccessToken } from '../../lib/jwt.js';
import { logger } from '../../lib/logger.js';
import { sendTokenLink } from '../../lib/mailer.js';
import { dummyVerify, hashPassword, verifyPassword } from '../../lib/password.js';
import { prisma } from '../../lib/prisma.js';
import { disconnectUser } from '../../lib/realtime.js';
import { isRedisReady, redis } from '../../lib/redis.js';
import { invalidateUserAuthCache } from '../../middlewares/auth.js';
import { consumeOrThrow, createLimiter } from '../../middlewares/rateLimit.js';

const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_TTL_MS = 30 * 60 * 1000;
const RACE_GRACE_MS = 10_000;

const loginEmailLimiter = createLimiter({ name: 'login_email', points: 10, durationSec: 15 * 60 });
const forgotEmailLimiter = createLimiter({ name: 'forgot_email', points: 3, durationSec: 60 * 60 });

export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const randomToken = () => randomBytes(32).toString('base64url');

export interface ClientMeta {
  ip?: string;
  userAgent?: string;
}

export interface SessionResult {
  accessToken: string;
  refreshToken: string;
  user: ReturnType<typeof toUser>;
}

async function issueSession(user: User, familyId: string, meta: ClientMeta): Promise<SessionResult> {
  const { token, jti } = signAccessToken(user);
  const refreshToken = randomToken();
  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: sha256(refreshToken),
      familyId,
      jti,
      userAgent: meta.userAgent?.slice(0, 255),
      ip: meta.ip,
      expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_SEC * 1000),
    },
  });
  return { accessToken: token, refreshToken, user: toUser(user) };
}

async function revokeAllSessions(userId: string) {
  await prisma.$transaction([
    prisma.refreshToken.deleteMany({ where: { userId } }),
    prisma.user.update({ where: { id: userId }, data: { tokenVersion: { increment: 1 } } }),
  ]);
  await invalidateUserAuthCache(userId);
  disconnectUser(userId);
}

export async function sendPasswordReset(user: Pick<User, 'id' | 'email'>) {
  const raw = randomToken();
  await prisma.authToken.create({
    data: { userId: user.id, kind: 'PASSWORD_RESET', tokenHash: sha256(raw), expiresAt: new Date(Date.now() + RESET_TTL_MS) },
  });
  sendTokenLink('resetPassword', user.email, raw);
}

export const authService = {
  async register(input: { fullName: string; email: string; password: string }) {
    const message = 'Registration received. If the email can be used you can now sign in.';
    const passwordHash = await hashPassword(input.password);
    const existing = await prisma.user.findUnique({ where: { email: input.email }, select: { id: true } });
    if (existing) return { message, userId: null };

    const verified = !env.EMAIL_VERIFICATION_REQUIRED;
    const user = await prisma.user.create({
      data: { fullName: input.fullName, email: input.email, passwordHash, emailVerified: verified },
    });
    if (!verified) {
      const raw = randomToken();
      await prisma.authToken.create({
        data: {
          userId: user.id,
          kind: 'EMAIL_VERIFY',
          tokenHash: sha256(raw),
          expiresAt: new Date(Date.now() + VERIFY_TTL_MS),
        },
      });
      sendTokenLink('verifyEmail', user.email, raw);
    }
    return { message, userId: user.id };
  },

  async verifyEmail(token: string) {
    const row = await prisma.authToken.findFirst({
      where: { tokenHash: sha256(token), kind: 'EMAIL_VERIFY', usedAt: null, expiresAt: { gt: new Date() } },
    });
    if (!row) throw new AppError('INVALID_TOKEN', 'Verification link is invalid or expired');
    await prisma.$transaction([
      prisma.authToken.update({ where: { id: row.id }, data: { usedAt: new Date() } }),
      prisma.user.update({ where: { id: row.userId }, data: { emailVerified: true } }),
    ]);
    return { message: 'Email verified. You can now sign in.' };
  },

  async login(input: { email: string; password: string }, meta: ClientMeta): Promise<SessionResult> {
    await consumeOrThrow(loginEmailLimiter, input.email, 'login_email');
    const invalid = () => new AppError('INVALID_CREDENTIALS', 'Invalid email or password');

    const user = await prisma.user.findUnique({ where: { email: input.email } });
    if (!user) {
      await dummyVerify(input.password);
      throw invalid();
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new AppError('LOCKED_OUT', 'Too many failed attempts. Try again later.', {
        retryAfterSeconds: Math.ceil((user.lockedUntil.getTime() - Date.now()) / 1000),
      });
    }
    if (!(await verifyPassword(user.passwordHash, input.password))) {
      const failed = user.failedLogins + 1;
      const lock = failed >= MAX_FAILED_LOGINS;
      await prisma.user.update({
        where: { id: user.id },
        data: lock ? { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCKOUT_MS) } : { failedLogins: failed },
      });
      logger.info({ userId: user.id, ip: meta.ip, locked: lock }, 'login.failed');
      throw invalid();
    }
    if (!user.isActive) throw new AppError('ACCOUNT_DISABLED', 'Account is disabled');
    if (env.EMAIL_VERIFICATION_REQUIRED && !user.emailVerified) {
      throw new AppError('EMAIL_NOT_VERIFIED', 'Please verify your email before signing in');
    }

    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() },
    });
    logger.info({ userId: user.id, ip: meta.ip }, 'login.success');
    return issueSession(updated, randomUUID(), meta);
  },

  async renew(rawToken: string | undefined, meta: ClientMeta): Promise<SessionResult> {
    if (!rawToken) throw new AppError('UNAUTHORIZED', 'Missing refresh token');
    const row = await prisma.refreshToken.findFirst({ where: { tokenHash: sha256(rawToken) } });
    if (!row || row.expiresAt <= new Date()) throw new AppError('TOKEN_INVALID', 'Refresh token invalid or expired');

    if (row.used) {
      // Benign multi-tab race: a sibling request rotated this token moments ago.
      const successor = await prisma.refreshToken.findFirst({
        where: { familyId: row.familyId, createdAt: { gt: row.createdAt } },
        orderBy: { createdAt: 'desc' },
      });
      if (successor && Date.now() - successor.createdAt.getTime() < RACE_GRACE_MS) {
        throw new AppError('TOKEN_INVALID', 'Refresh token already rotated, retry with the new cookie', { retry: true });
      }
      await revokeAllSessions(row.userId);
      logger.warn({ userId: row.userId, familyId: row.familyId, ip: meta.ip }, 'refresh.reuse_detected');
      throw new AppError('REUSE_DETECTED', 'Session revoked, please sign in again');
    }

    const claimed = await prisma.refreshToken.updateMany({ where: { id: row.id, used: false }, data: { used: true } });
    if (claimed.count !== 1) {
      throw new AppError('TOKEN_INVALID', 'Refresh token already rotated, retry with the new cookie', { retry: true });
    }

    const user = await prisma.user.findUnique({ where: { id: row.userId } });
    if (!user) throw new AppError('TOKEN_INVALID', 'Refresh token invalid');
    if (!user.isActive) {
      await prisma.refreshToken.deleteMany({ where: { userId: user.id } });
      throw new AppError('ACCOUNT_DISABLED', 'Account is disabled');
    }
    return issueSession(user, row.familyId, meta);
  },

  /** Returns the signed out user, or null when neither token identifies one. */
  async logout(accessToken: string | null, rawRefresh: string | undefined) {
    let userId: string | null = null;
    if (accessToken) {
      try {
        const claims = verifyAccessToken(accessToken);
        userId = claims.sub;
        const ttl = claims.exp - Math.floor(Date.now() / 1000);
        if (ttl > 0 && isRedisReady()) await redis.set(`revoked_jti:${claims.jti}`, '1', 'EX', ttl + 60);
      } catch {
        /* an invalid or expired access token needs no blacklisting */
      }
    }
    if (rawRefresh) {
      const row = await prisma.refreshToken.findFirst({ where: { tokenHash: sha256(rawRefresh) } });
      if (row) {
        userId ??= row.userId;
        await prisma.refreshToken.deleteMany({ where: { familyId: row.familyId } });
      }
    }
    return userId;
  },

  async forgotPassword(email: string) {
    const message = 'If that email exists, a reset link was sent.';
    await consumeOrThrow(forgotEmailLimiter, email, 'forgot_email');
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || !user.isActive) return { message };
    await sendPasswordReset(user);
    return { message };
  },

  async resetPassword(token: string, newPassword: string) {
    const row = await prisma.authToken.findFirst({
      where: { tokenHash: sha256(token), kind: 'PASSWORD_RESET', usedAt: null, expiresAt: { gt: new Date() } },
    });
    if (!row) throw new AppError('INVALID_TOKEN', 'Reset link is invalid or expired');
    const passwordHash = await hashPassword(newPassword);
    await prisma.$transaction([
      prisma.authToken.update({ where: { id: row.id }, data: { usedAt: new Date() } }),
      prisma.user.update({
        where: { id: row.userId },
        data: { passwordHash, failedLogins: 0, lockedUntil: null },
      }),
    ]);
    await revokeAllSessions(row.userId);
    logger.info({ userId: row.userId }, 'password.reset');
    return { message: 'Password has been reset. Please sign in.', userId: row.userId };
  },

  async changePassword(
    userId: string,
    input: { currentPassword: string; newPassword: string },
    meta: ClientMeta,
  ): Promise<SessionResult> {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new AppError('UNAUTHORIZED');
    if (!(await verifyPassword(user.passwordHash, input.currentPassword))) {
      throw new AppError('INVALID_CREDENTIALS', 'Current password is incorrect');
    }
    await prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(input.newPassword) } });
    await revokeAllSessions(userId);
    const fresh = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    logger.info({ userId }, 'password.changed');
    return issueSession(fresh, randomUUID(), meta);
  },
};
