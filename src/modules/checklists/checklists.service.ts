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

  async updateItem(id: string, data: { content?: string; isCompleted?: boolean }) {
    return item(await prisma.checklistItem.update({ where: { id }, data }));
  },

  async removeItem(id: string) {
    await prisma.checklistItem.delete({ where: { id } });
  },
};
