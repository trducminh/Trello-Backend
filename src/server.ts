import { createApp } from './app.js';
import { env } from './config/env.js';
import { startDueSoonJob } from './jobs/dueSoon.js';
import { logger } from './lib/logger.js';
import { ensureBucket } from './lib/minio.js';
import { prisma } from './lib/prisma.js';
import { closeRealtime, initRealtime } from './lib/realtime.js';
import { connectRedis, redis } from './lib/redis.js';

async function main() {
  await connectRedis();
  await ensureBucket();
  const server = createApp().listen(env.PORT, () => logger.info({ port: env.PORT, env: env.APP_ENV }, 'api listening'));
  initRealtime(server);
  const stopDueSoonJob = startDueSoonJob();

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'shutting down');
    stopDueSoonJob();
    closeRealtime();
    server.close(async () => {
      await prisma.$disconnect().catch(() => undefined);
      redis.disconnect();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  logger.fatal({ err }, 'failed to start');
  process.exit(1);
});
