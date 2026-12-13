import type { NextFunction, Request, Response } from 'express';
import type { SystemRole } from '@prisma/client';
import { AppError, forbidden } from '../lib/http.js';
import { verifyAccessToken } from '../lib/jwt.js';
import { prisma } from '../lib/prisma.js';
import { cacheDel, cacheGet, cacheSet, isRedisReady, redis } from '../lib/redis.js';

interface AuthState {
  tv: number;
  isActive: boolean;
  systemRole: SystemRole;
}

const stateKey = (userId: string) => `user_auth:${userId}`;

export const invalidateUserAuthCache = (userId: string) => cacheDel(stateKey(userId));

async function loadAuthState(userId: string): Promise<AuthState | null> {
  const cached = await cacheGet<AuthState>(stateKey(userId));
  if (cached) return cached;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { tokenVersion: true, isActive: true, systemRole: true },
  });
  if (!user) return null;
  const state = { tv: user.tokenVersion, isActive: user.isActive, systemRole: user.systemRole };
  await cacheSet(stateKey(userId), state, 60);
  return state;
}

export function bearerToken(req: Request) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

/** Full access token check shared by HTTP requests and the Socket.IO handshake. */
export async function authenticateToken(token: string | null) {
  if (!token) throw new AppError('UNAUTHORIZED', 'Missing access token');
  const claims = verifyAccessToken(token);

  // The blacklist is a security control: if Redis is down we cannot honour logouts, so fail closed.
  if (!isRedisReady()) throw new AppError('INTERNAL', 'Auth service temporarily unavailable');
  if (await redis.exists(`revoked_jti:${claims.jti}`)) throw new AppError('TOKEN_INVALID', 'Token revoked');

  const state = await loadAuthState(claims.sub);
  if (!state || state.tv !== claims.tv) throw new AppError('TOKEN_INVALID', 'Token revoked');
  if (!state.isActive) throw new AppError('ACCOUNT_DISABLED', 'Account is disabled');

  return { userId: claims.sub, systemRole: state.systemRole, jti: claims.jti, exp: claims.exp };
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  req.auth = await authenticateToken(bearerToken(req));
  next();
}

export function requireSuperAdmin(req: Request, _res: Response, next: NextFunction) {
  if (req.auth?.systemRole !== 'SUPER_ADMIN') throw forbidden();
  next();
}

export const currentUserId = (req: Request) => {
  if (!req.auth) throw new AppError('UNAUTHORIZED');
  return req.auth.userId;
};
