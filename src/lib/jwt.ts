import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AppError } from './http.js';

const ALG = 'HS256' as const;

export interface AccessClaims {
  sub: string;
  jti: string;
  tv: number;
  role: string;
  exp: number;
  iat: number;
}

export function signAccessToken(user: { id: string; tokenVersion: number; systemRole: string }) {
  const jti = randomUUID();
  const token = jwt.sign({ tv: user.tokenVersion, role: user.systemRole }, env.JWT_SECRET, {
    algorithm: ALG,
    subject: user.id,
    jwtid: jti,
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    expiresIn: env.ACCESS_TOKEN_TTL_SEC,
    notBefore: 0,
  });
  return { token, jti };
}

export function verifyAccessToken(token: string): AccessClaims {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET, {
      algorithms: [ALG],
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      clockTolerance: 30,
    });
    if (typeof payload === 'string' || !payload.sub || !payload.jti || typeof payload.tv !== 'number') {
      throw new AppError('TOKEN_INVALID', 'Invalid access token');
    }
    return payload as AccessClaims;
  } catch (err) {
    if (err instanceof AppError) throw err;
    if (err instanceof jwt.TokenExpiredError) throw new AppError('TOKEN_EXPIRED', 'Access token expired');
    throw new AppError('TOKEN_INVALID', 'Invalid access token');
  }
}
