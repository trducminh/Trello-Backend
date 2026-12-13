import type { Prisma } from '@prisma/client';
import { logger } from './logger.js';
import { prisma } from './prisma.js';

export type ActivityAction =
  | 'card.created'
  | 'card.moved'
  | 'card.updated'
  | 'card.archived'
  | 'card.deleted'
  | 'card.member_added'
  | 'card.member_removed'
  | 'comment.created'
  | 'checklist_item.completed'
  | 'attachment.added'
  | 'list.created'
  | 'list.renamed'
  | 'list.archived'
  | 'list.moved'
  | 'board.updated';

export const excerpt = (text: string) => [...text].slice(0, 120).join('');

/** Never rejects: a failed log entry must not fail the mutation it describes. */
export async function logActivity(entry: {
  actorId: string;
  boardId: string;
  cardId?: string | null;
  action: ActivityAction;
  meta?: Prisma.InputJsonValue;
}) {
  try {
    await prisma.activityLog.create({ data: { ...entry, cardId: entry.cardId ?? null, meta: entry.meta ?? {} } });
  } catch (err) {
    logger.warn({ err, action: entry.action }, 'activity log write failed');
  }
}
