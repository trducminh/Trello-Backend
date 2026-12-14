import { logActivity } from '../../lib/activity.js';
import { toList } from '../../lib/dto.js';
import { positionAfter, positionAfterAll, positionBetweenIds } from '../../lib/position.js';
import { prisma } from '../../lib/prisma.js';
import { invalidateBoardStats } from '../stats/stats.service.js';

interface Ctx {
  userId: string;
  boardId: string;
}

export const listsService = {
  async create({ userId, boardId }: Ctx, name: string) {
    const last = await prisma.list.findFirst({ where: { boardId }, orderBy: { position: 'desc' }, select: { position: true } });
    const list = await prisma.list.create({ data: { boardId, name, position: positionAfter(last?.position) } });
    await invalidateBoardStats(boardId);
    await logActivity({ actorId: userId, boardId, action: 'list.created', meta: { listId: list.id, name } });
    return { ...toList(list), cards: [] };
  },

  async update({ userId, boardId }: Ctx, id: string, data: { name?: string; isDone?: boolean }) {
    const list = await prisma.list.update({ where: { id }, data });
    await invalidateBoardStats(boardId);
    if (data.name !== undefined) {
      await logActivity({ actorId: userId, boardId, action: 'list.renamed', meta: { listId: id, name: list.name } });
    }
    return toList(list);
  },

  async move({ userId, boardId }: Ctx, id: string, prevId?: string | null, nextId?: string | null) {
    const siblings = await prisma.list.findMany({
      where: { boardId, isArchived: false, id: { not: id } },
      select: { id: true, position: true },
    });
    const position = positionBetweenIds(siblings, prevId, nextId);
    const list = await prisma.list.update({ where: { id }, data: { position } });
    await logActivity({ actorId: userId, boardId, action: 'list.moved', meta: { listId: id, name: list.name } });
    return toList(list);
  },

  async archive({ userId, boardId }: Ctx, id: string, isArchived: boolean) {
    const current = await prisma.list.findUniqueOrThrow({ where: { id }, select: { isArchived: true } });
    if (current.isArchived === isArchived) return toList(await prisma.list.findUniqueOrThrow({ where: { id } }));
    // Restored lists go last: their old position may have been reused while they were archived.
    const position = isArchived
      ? undefined
      : positionAfterAll(await prisma.list.findMany({ where: { boardId, id: { not: id } }, select: { position: true } }));
    const list = await prisma.list.update({ where: { id }, data: { isArchived, position } });
    await invalidateBoardStats(boardId);
    await logActivity({ actorId: userId, boardId, action: 'list.archived', meta: { listId: id, name: list.name, isArchived } });
    return toList(list);
  },

  async remove(id: string, boardId: string) {
    await prisma.list.delete({ where: { id } });
    await invalidateBoardStats(boardId);
  },
};
