import type { BoardRole, Prisma } from '@prisma/client';
import { generateNKeysBetween } from 'fractional-indexing';
import { logActivity } from '../../lib/activity.js';
import { cardSummaryInclude, toCardSummary, toLabel, toList, toMemberUser, userSelect } from '../../lib/dto.js';
import { AppError, notFound } from '../../lib/http.js';
import { prisma } from '../../lib/prisma.js';
import { canManageWorkspace, effectiveBoardRole, isUuid } from '../../middlewares/access.js';

const boardShape = {
  id: true,
  workspaceId: true,
  name: true,
  description: true,
  background: true,
  isArchived: true,
} satisfies Prisma.BoardSelect;

const DEFAULT_LISTS = [
  { name: 'To Do', isDone: false },
  { name: 'In Progress', isDone: false },
  { name: 'Done', isDone: true },
];

export type SearchFilters = {
  q?: string;
  memberId?: string;
  labelId?: string;
  listId?: string;
  priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
  due?: 'overdue' | 'today' | 'week' | 'none';
};

/** Builds the Prisma where-clause for card search; pure so it can be unit tested. */
export function buildSearchWhere(boardId: string, f: SearchFilters, now = new Date()): Prisma.CardWhereInput {
  const where: Prisma.CardWhereInput = { isArchived: false, list: { boardId, isArchived: false } };
  if (f.q) where.title = { contains: f.q, mode: 'insensitive' };
  if (f.memberId) where.members = { some: { userId: f.memberId } };
  if (f.labelId) where.labels = { some: { labelId: f.labelId } };
  if (f.listId) where.listId = f.listId;
  if (f.priority) where.priority = f.priority;
  if (f.due) {
    const startOfDay = new Date(now);
    startOfDay.setUTCHours(0, 0, 0, 0);
    const endOfDay = new Date(startOfDay.getTime() + 24 * 3600 * 1000);
    switch (f.due) {
      case 'none':
        where.dueDate = null;
        break;
      case 'overdue':
        where.dueDate = { lt: now };
        where.list = { boardId, isArchived: false, isDone: false };
        break;
      case 'today':
        where.dueDate = { gte: startOfDay, lt: endOfDay };
        break;
      case 'week':
        where.dueDate = { gte: startOfDay, lt: new Date(startOfDay.getTime() + 7 * 24 * 3600 * 1000) };
        break;
    }
  }
  return where;
}

export const boardsService = {
  async listForWorkspace(workspaceId: string, archived: boolean) {
    return prisma.board.findMany({
      where: { workspaceId, isArchived: archived },
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, description: true, background: true, isArchived: true },
    });
  },

  async create(workspaceId: string, userId: string, data: { name: string; description?: string | null; background?: string | null }) {
    const positions = generateNKeysBetween(null, null, DEFAULT_LISTS.length);
    return prisma.board.create({
      data: {
        workspaceId,
        name: data.name,
        description: data.description ?? null,
        background: data.background ?? null,
        createdById: userId,
        members: { create: { userId, role: 'ADMIN' } },
        lists: { create: DEFAULT_LISTS.map((l, i) => ({ ...l, position: positions[i] })) },
      },
      select: boardShape,
    });
  },

  async get(boardId: string, myRole: BoardRole) {
    const board = await prisma.board.findUnique({
      where: { id: boardId },
      select: {
        ...boardShape,
        labels: { orderBy: { createdAt: 'asc' } },
        members: { select: { userId: true, role: true } },
        lists: {
          where: { isArchived: false },
          orderBy: { position: 'asc' },
          include: {
            cards: { where: { isArchived: false }, orderBy: { position: 'asc' }, include: cardSummaryInclude },
          },
        },
      },
    });
    if (!board) throw notFound('Board');
    const wsMembers = await prisma.workspaceMember.findMany({
      where: { workspaceId: board.workspaceId },
      orderBy: { createdAt: 'asc' },
      include: { user: { select: userSelect } },
    });
    const boardRoles = new Map(board.members.map((m) => [m.userId, m.role]));
    return {
      id: board.id,
      workspaceId: board.workspaceId,
      name: board.name,
      description: board.description,
      background: board.background,
      isArchived: board.isArchived,
      myRole,
      members: wsMembers.map((m) => ({
        ...toMemberUser(m.user, effectiveBoardRole(m.role, boardRoles.get(m.userId)) ?? 'MEMBER'),
        // Workspace OWNER/ADMIN are always board ADMIN, so their board role cannot be changed.
        roleLocked: canManageWorkspace(m.role),
      })),
      labels: board.labels.map(toLabel),
      lists: board.lists.map((l) => ({ ...toList(l), cards: l.cards.map(toCardSummary) })),
    };
  },

  async update(
    boardId: string,
    userId: string,
    data: { name?: string; description?: string | null; background?: string | null; isArchived?: boolean },
  ) {
    const board = await prisma.board.update({ where: { id: boardId }, data, select: boardShape });
    await logActivity({ actorId: userId, boardId, action: 'board.updated', meta: { fields: Object.keys(data) } });
    return board;
  },

  async remove(boardId: string) {
    await prisma.board.delete({ where: { id: boardId } });
  },

  async setMemberRole(boardId: string, workspaceId: string, userId: string, role: BoardRole) {
    if (!isUuid(userId)) throw notFound('Member');
    const wm = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      include: { user: { select: userSelect } },
    });
    if (!wm) throw new AppError('NOT_FOUND', 'User is not a member of this workspace');
    const bm = await prisma.boardMember.upsert({
      where: { boardId_userId: { boardId, userId } },
      create: { boardId, userId, role },
      update: { role },
    });
    return toMemberUser(wm.user, effectiveBoardRole(wm.role, bm.role) ?? 'MEMBER');
  },

  async archivedItems(boardId: string) {
    const [lists, cards] = await Promise.all([
      prisma.list.findMany({
        where: { boardId, isArchived: true },
        orderBy: { updatedAt: 'desc' },
        select: { id: true, name: true, _count: { select: { cards: { where: { isArchived: false } } } } },
      }),
      prisma.card.findMany({
        where: { isArchived: true, list: { boardId } },
        orderBy: { updatedAt: 'desc' },
        select: { id: true, title: true, list: { select: { id: true, name: true, isArchived: true } } },
      }),
    ]);
    return { lists: lists.map((l) => ({ id: l.id, name: l.name, cardCount: l._count.cards })), cards };
  },

  async search(boardId: string, filters: SearchFilters) {
    const cards = await prisma.card.findMany({
      where: buildSearchWhere(boardId, filters),
      orderBy: [{ list: { position: 'asc' } }, { position: 'asc' }],
      include: cardSummaryInclude,
      take: 200,
    });
    return cards.map(toCardSummary);
  },
};
