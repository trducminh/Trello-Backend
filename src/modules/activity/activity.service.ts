import { toUser, userSelect } from '../../lib/dto.js';
import { newestFirst, olderThan, toPage, type PageQuery } from '../../lib/pagination.js';
import { prisma } from '../../lib/prisma.js';

export const activityService = {
  async list(scope: { boardId: string } | { cardId: string }, { cursor, limit }: PageQuery) {
    const rows = await prisma.activityLog.findMany({
      where: { ...scope, ...olderThan(cursor) },
      orderBy: newestFirst,
      take: limit + 1,
      include: { actor: { select: userSelect }, card: { select: { id: true, title: true } } },
    });
    return toPage(rows, limit, (a) => ({
      id: a.id,
      action: a.action,
      createdAt: a.createdAt.toISOString(),
      actor: toUser(a.actor),
      boardId: a.boardId,
      card: a.card,
      meta: a.meta,
    }));
  },
};
