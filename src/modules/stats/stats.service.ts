import type { Priority, Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { cacheDel, cacheGet, cacheSet } from '../../lib/redis.js';

export interface Stats {
  total: number;
  done: number;
  inProgress: number;
  overdue: number;
  byList: { listId: string; name: string; count: number }[];
  byPriority: Record<Priority, number>;
}

const STATS_TTL_SEC = 30;
const boardKey = (boardId: string) => `stats:board:${boardId}`;

export const invalidateBoardStats = (boardId: string) => cacheDel(boardKey(boardId));

export function emptyStats(): Stats {
  return { total: 0, done: 0, inProgress: 0, overdue: 0, byList: [], byPriority: { LOW: 0, MEDIUM: 0, HIGH: 0, URGENT: 0 } };
}

/** Pure aggregation so it can be unit-tested without a DB. */
export function buildStats(
  lists: { id: string; name: string; isDone: boolean; count: number }[],
  byPriority: { priority: Priority; count: number }[],
  overdue: number,
): Stats {
  const stats = emptyStats();
  for (const l of lists) {
    stats.total += l.count;
    if (l.isDone) stats.done += l.count;
    stats.byList.push({ listId: l.id, name: l.name, count: l.count });
  }
  stats.inProgress = stats.total - stats.done;
  stats.overdue = overdue;
  for (const p of byPriority) stats.byPriority[p.priority] = p.count;
  return stats;
}

export async function computeStats(boardIds: string[]): Promise<Stats> {
  if (boardIds.length === 0) return emptyStats();
  const listWhere: Prisma.ListWhereInput = { boardId: { in: boardIds }, isArchived: false };
  const cardWhere: Prisma.CardWhereInput = { isArchived: false, list: listWhere };

  const [lists, priorities, overdue] = await Promise.all([
    prisma.list.findMany({
      where: listWhere,
      orderBy: [{ boardId: 'asc' }, { position: 'asc' }],
      select: { id: true, name: true, isDone: true, _count: { select: { cards: { where: { isArchived: false } } } } },
    }),
    prisma.card.groupBy({ by: ['priority'], where: cardWhere, _count: { _all: true } }),
    prisma.card.count({
      where: { isArchived: false, dueDate: { lt: new Date() }, list: { ...listWhere, isDone: false } },
    }),
  ]);

  return buildStats(
    lists.map((l) => ({ id: l.id, name: l.name, isDone: l.isDone, count: l._count.cards })),
    priorities.map((p) => ({ priority: p.priority, count: p._count._all })),
    overdue,
  );
}

export async function boardStats(boardId: string) {
  const cached = await cacheGet<Stats>(boardKey(boardId));
  if (cached) return cached;
  const stats = await computeStats([boardId]);
  await cacheSet(boardKey(boardId), stats, STATS_TTL_SEC);
  return stats;
}

export async function workspaceStats(workspaceId: string) {
  const boards = await prisma.board.findMany({ where: { workspaceId, isArchived: false }, select: { id: true } });
  return computeStats(boards.map((b) => b.id));
}
