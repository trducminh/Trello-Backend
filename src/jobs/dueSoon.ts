import { logger } from '../lib/logger.js';
import { isRedisReady, redis } from '../lib/redis.js';
import { notificationsService } from '../modules/notifications/notifications.service.js';

const INTERVAL_MS = 5 * 60 * 1000;
const LOCK_KEY = 'lock:due_soon';

async function tick() {
  if (!isRedisReady()) return;
  try {
    // Slightly shorter than the interval so the next tick can always take the lock.
    if ((await redis.set(LOCK_KEY, '1', 'EX', INTERVAL_MS / 1000 - 10, 'NX')) !== 'OK') return;
    const count = await notificationsService.dueSoon();
    if (count > 0) logger.info({ count }, 'due soon notifications sent');
  } catch (err) {
    logger.error({ err }, 'due soon job failed');
  }
}

export function startDueSoonJob() {
  void tick();
  const timer = setInterval(() => void tick(), INTERVAL_MS);
  return () => clearInterval(timer);
}
