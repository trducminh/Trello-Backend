import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from './logger.js';

// lazyConnect + bounded retries: a Redis outage must not crash the process at boot.
export const redis = new Redis(env.REDIS_URL, {
  lazyConnect: true,
  enableOfflineQueue: false,
  maxRetriesPerRequest: 1,
  retryStrategy: (times) => Math.min(times * 500, 5000),
});

let lastErrorLog = 0;
redis.on('error', (err) => {
  const now = Date.now();
  if (now - lastErrorLog > 30_000) {
    lastErrorLog = now;
    logger.warn({ err: err.message }, 'redis error');
  }
});

export async function connectRedis() {
  try {
    await redis.connect();
    logger.info('redis connected');
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'redis unavailable at boot, will keep retrying');
  }
}

export const isRedisReady = () => redis.status === 'ready';

export async function cacheGet<T>(key: string): Promise<T | null> {
  if (!isRedisReady()) return null;
  try {
    const raw = await redis.get(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export async function cacheSet(key: string, value: unknown, ttlSec: number) {
  if (!isRedisReady()) return;
  try {
    await redis.set(key, JSON.stringify(value), 'EX', ttlSec);
  } catch {
    /* cache is best effort */
  }
}

export async function cacheDel(...keys: string[]) {
  if (!isRedisReady() || keys.length === 0) return;
  try {
    await redis.del(...keys);
  } catch {
    /* cache is best effort */
  }
}
