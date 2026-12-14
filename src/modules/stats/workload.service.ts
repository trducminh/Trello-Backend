import type { Priority, Prisma } from '@prisma/client';
import { z } from 'zod';
import { toUser, userSelect } from '../../lib/dto.js';
import { prisma } from '../../lib/prisma.js';

export const workloadCardsQuery = z.object({ memberId: z.union([z.literal('none'), z.string().uuid()]) });

export const workloadThresholdsSchema = z
  .object({ low: z.number().int().min(1).max(999), high: z.number().int().min(2).max(1000) })
  .refine((v) => v.low < v.high, 'low must be smaller than high');

export interface Thresholds {
  low: number;
  high: number;
}

export interface WorkloadCard {
  dueDate: Date | null;
  priority: Priority;
  isDone: boolean;
  memberIds: string[];
}

export type WorkloadLevel = 'NONE' | 'LOW' | 'NORMAL' | 'HIGH';

/** Based on unfinished cards: finished work no longer weighs on anyone. */
export function workloadLevel(open: number, t: Thresholds): WorkloadLevel {
  if (open === 0) return 'NONE';
  if (open <= t.low) return 'LOW';
  return open <= t.high ? 'NORMAL' : 'HIGH';
}

/** total = done + inProgress + overdue. A card assigned to several members counts once for each of them. */
export function aggregateWorkload(cards: WorkloadCard[], memberIds: string[], t: Thresholds, now = new Date()) {
  const empty = () => ({ total: 0, done: 0, inProgress: 0, overdue: 0, byPriority: { LOW: 0, MEDIUM: 0, HIGH: 0, URGENT: 0 } });
  const rows = new Map(memberIds.map((id) => [id, empty()]));
  let assigned = 0;
  for (const c of cards) {
    if (c.memberIds.length) assigned++;
    for (const id of c.memberIds) {
      const row = rows.get(id);
      if (!row) continue;
      row.total++;
      row.byPriority[c.priority]++;
      if (c.isDone) row.done++;
      else if (c.dueDate && c.dueDate < now) row.overdue++;
      else row.inProgress++;
    }
  }
  const members = [...rows].map(([userId, r]) => ({ userId, ...r, level: workloadLevel(r.inProgress + r.overdue, t) }));
  return {
    summary: {
      assigned,
      unassigned: cards.length - assigned,
      members: members.length,
      overloaded: members.filter((m) => m.level === 'HIGH').length,
    },
    members,
  };
}

interface Scope {
  workspaceId: string;
  boardId?: string;
}

const cardsIn = ({ workspaceId, boardId }: Scope): Prisma.CardWhereInput => ({
  isArchived: false,
  list: { isArchived: false, board: boardId ? { id: boardId } : { workspaceId, isArchived: false } },
});

export const workloadService = {
  async summary(scope: Scope) {
    const [ws, members, cards] = await Promise.all([
      prisma.workspace.findUniqueOrThrow({ where: { id: scope.workspaceId }, select: { workloadLow: true, workloadHigh: true } }),
      prisma.workspaceMember.findMany({
        where: { workspaceId: scope.workspaceId },
        orderBy: { createdAt: 'asc' },
        select: { user: { select: userSelect } },
      }),
      prisma.card.findMany({
        where: cardsIn(scope),
        select: { dueDate: true, priority: true, list: { select: { isDone: true } }, members: { select: { userId: true } } },
      }),
    ]);
    const thresholds = { low: ws.workloadLow, high: ws.workloadHigh };
    const users = new Map(members.map((m) => [m.user.id, toUser(m.user)]));
    const result = aggregateWorkload(
      cards.map((c) => ({ dueDate: c.dueDate, priority: c.priority, isDone: c.list.isDone, memberIds: c.members.map((m) => m.userId) })),
      [...users.keys()],
      thresholds,
    );
    return {
      thresholds,
      summary: result.summary,
      members: result.members.map(({ userId, ...m }) => ({ user: users.get(userId)!, ...m })),
    };
  },

  async cards(scope: Scope, memberId: string) {
    const cards = await prisma.card.findMany({
      where: { ...cardsIn(scope), members: memberId === 'none' ? { none: {} } : { some: { userId: memberId } } },
      orderBy: [{ list: { isDone: 'asc' } }, { dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
      take: 200,
      select: {
        id: true,
        title: true,
        dueDate: true,
        priority: true,
        list: { select: { name: true, isDone: true, board: { select: { id: true, name: true } } } },
        members: { select: { userId: true } },
      },
    });
    return cards.map(({ list: { board, ...list }, members, dueDate, ...c }) => ({
      ...c,
      dueDate: dueDate?.toISOString() ?? null,
      list,
      board,
      memberIds: members.map((m) => m.userId),
    }));
  },

  async setThresholds(workspaceId: string, { low, high }: Thresholds) {
    await prisma.workspace.update({ where: { id: workspaceId }, data: { workloadLow: low, workloadHigh: high } });
    return { low, high };
  },
};
