import { logActivity } from '../../lib/activity.js';
import { positionAfter } from '../../lib/position.js';
import { prisma } from '../../lib/prisma.js';

const item = (i: { id: string; content: string; isCompleted: boolean; position: string }) => ({
  id: i.id,
  content: i.content,
  isCompleted: i.isCompleted,
  position: i.position,
});

export const checklistsService = {
  async create(cardId: string, title: string) {
    const last = await prisma.checklist.findFirst({ where: { cardId }, orderBy: { position: 'desc' }, select: { position: true } });
    const cl = await prisma.checklist.create({ data: { cardId, title, position: positionAfter(last?.position) } });
    return { id: cl.id, title: cl.title, position: cl.position, items: [] };
  },

  async update(id: string, title: string) {
    const cl = await prisma.checklist.update({
      where: { id },
      data: { title },
      include: { items: { orderBy: { position: 'asc' } } },
    });
    return { id: cl.id, title: cl.title, position: cl.position, items: cl.items.map(item) };
  },

  async remove(id: string) {
    await prisma.checklist.delete({ where: { id } });
  },

  async addItem(checklistId: string, content: string) {
    const last = await prisma.checklistItem.findFirst({
      where: { checklistId },
      orderBy: { position: 'desc' },
      select: { position: true },
    });
    return item(await prisma.checklistItem.create({ data: { checklistId, content, position: positionAfter(last?.position) } }));
  },

  async updateItem(
    ctx: { userId: string; boardId: string; cardId?: string },
    id: string,
    data: { content?: string; isCompleted?: boolean },
  ) {
    const before = await prisma.checklistItem.findUniqueOrThrow({ where: { id }, select: { isCompleted: true } });
    const updated = await prisma.checklistItem.update({ where: { id }, data });
    if (updated.isCompleted !== before.isCompleted) {
      await logActivity({
        actorId: ctx.userId,
        boardId: ctx.boardId,
        cardId: ctx.cardId,
        action: 'checklist_item.completed',
        meta: { itemId: id, content: updated.content, isCompleted: updated.isCompleted },
      });
    }
    return { ...item(updated), checklistId: updated.checklistId };
  },

  async removeItem(id: string) {
    return prisma.checklistItem.delete({ where: { id }, select: { checklistId: true } });
  },
};
