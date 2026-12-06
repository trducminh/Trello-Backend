import { toList } from '../../lib/dto.js';
import { positionAfter, positionBetweenIds } from '../../lib/position.js';
import { prisma } from '../../lib/prisma.js';
import { invalidateBoardStats } from '../stats/stats.service.js';

export const listsService = {
  async create(boardId: string, name: string) {
    const last = await prisma.list.findFirst({ where: { boardId }, orderBy: { position: 'desc' }, select: { position: true } });
    const list = await prisma.list.create({ data: { boardId, name, position: positionAfter(last?.position) } });
    await invalidateBoardStats(boardId);
    return { ...toList(list), cards: [] };
  },

  async update(id: string, boardId: string, data: { name?: string; isDone?: boolean }) {
    const list = await prisma.list.update({ where: { id }, data });
    await invalidateBoardStats(boardId);
    return toList(list);
  },

  async move(id: string, boardId: string, prevId?: string | null, nextId?: string | null) {
    const siblings = await prisma.list.findMany({
      where: { boardId, isArchived: false, id: { not: id } },
      select: { id: true, position: true },
    });
    const position = positionBetweenIds(siblings, prevId, nextId);
    return toList(await prisma.list.update({ where: { id }, data: { position } }));
  },

  async archive(id: string, boardId: string, isArchived: boolean) {
    const list = await prisma.list.update({ where: { id }, data: { isArchived } });
    await invalidateBoardStats(boardId);
    return toList(list);
  },

  async remove(id: string, boardId: string) {
    await prisma.list.delete({ where: { id } });
    await invalidateBoardStats(boardId);
  },
};
