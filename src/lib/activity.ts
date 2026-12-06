import type { Prisma } from '@prisma/client';
import { logger } from './logger.js';
import { prisma } from './prisma.js';

export function logActivity(entry: {
  actorId: string;
  boardId: string;
  cardId?: string | null;
  action: string;
  meta?: Prisma.InputJsonValue;
}) {
  prisma.activityLog
    .create({ data: { ...entry, cardId: entry.cardId ?? null, meta: entry.meta ?? {} } })
    .catch((err: unknown) => logger.warn({ err, action: entry.action }, 'activity log write failed'));
}
