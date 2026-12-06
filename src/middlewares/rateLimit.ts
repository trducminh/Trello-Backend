import type { NextFunction, Request, Response } from 'express';
import { RateLimiterRedis, RateLimiterRes } from 'rate-limiter-flexible';
import { AppError } from '../lib/http.js';
import { logger } from '../lib/logger.js';
import { isRedisReady, redis } from '../lib/redis.js';

interface LimitOptions {
  name: string;
  points: number;
  durationSec: number;
  key?: (req: Request) => string | null;
}

let lastWarn = 0;
function warnFailOpen(name: string) {
  const now = Date.now();
  if (now - lastWarn > 60_000) {
    lastWarn = now;
    logger.warn({ limiter: name }, 'rate limiter unavailable (redis down), failing open');
  }
}

export async function consumeOrThrow(limiter: RateLimiterRedis, key: string, name: string) {
  if (!isRedisReady()) return warnFailOpen(name);
  try {
    await limiter.consume(key);
  } catch (err) {
    if (err instanceof RateLimiterRes) {
      throw new AppError('RATE_LIMITED', 'Too many requests, try again later', {
        retryAfterSeconds: Math.ceil(err.msBeforeNext / 1000),
      });
    }
    warnFailOpen(name);
  }
}

export function createLimiter({ name, points, durationSec }: Omit<LimitOptions, 'key'>) {
  return new RateLimiterRedis({ storeClient: redis, keyPrefix: `rl:${name}`, points, duration: durationSec });
}

export function rateLimit(opts: LimitOptions) {
  const limiter = createLimiter(opts);
  return async (req: Request, res: Response, next: NextFunction) => {
    const key = opts.key ? opts.key(req) : req.ip ?? 'unknown';
    if (key) {
      try {
        await consumeOrThrow(limiter, key, opts.name);
      } catch (err) {
        if (err instanceof AppError && err.code === 'RATE_LIMITED') {
          const d = err.details as { retryAfterSeconds: number };
          res.setHeader('Retry-After', String(d.retryAfterSeconds));
        }
        throw err;
      }
    }
    next();
  };
}

export const apiLimiter = rateLimit({ name: 'api', points: 600, durationSec: 60 });
export const authIpLimiter = rateLimit({ name: 'auth_ip', points: 20, durationSec: 60 });
