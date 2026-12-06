import { toLabel } from '../../lib/dto.js';
import { prisma } from '../../lib/prisma.js';

export const labelsService = {
  async list(boardId: string) {
    const labels = await prisma.label.findMany({ where: { boardId }, orderBy: { createdAt: 'asc' } });
    return labels.map(toLabel);
  },

  async create(boardId: string, data: { name: string; color: string }) {
    return toLabel(await prisma.label.create({ data: { boardId, name: data.name, color: data.color.toUpperCase() } }));
  },

  async update(id: string, data: { name?: string; color?: string }) {
    return toLabel(
      await prisma.label.update({ where: { id }, data: { ...data, color: data.color?.toUpperCase() } }),
    );
  },

  async remove(id: string) {
    await prisma.label.delete({ where: { id } });
  },
};
