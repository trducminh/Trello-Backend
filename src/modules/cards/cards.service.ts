import { logActivity } from '../../lib/activity.js';
import { cardSummaryInclude, toCardSummary, toLabel, toUser, userSelect } from '../../lib/dto.js';
import { AppError, notFound } from '../../lib/http.js';
import { positionAfter, positionBetweenIds } from '../../lib/position.js';
import { prisma } from '../../lib/prisma.js';
import { isUuid } from '../../middlewares/access.js';
import { invalidateBoardStats } from '../stats/stats.service.js';

interface Ctx {
  userId: string;
  boardId: string;
}

async function summary(id: string) {
  return toCardSummary(await prisma.card.findUniqueOrThrow({ where: { id }, include: cardSummaryInclude }));
}

export const cardsService = {
  async create(ctx: Ctx, listId: string, title: string) {
    const last = await prisma.card.findFirst({ where: { listId }, orderBy: { position: 'desc' }, select: { position: true } });
    const card = await prisma.card.create({
      data: { listId, title, position: positionAfter(last?.position), createdById: ctx.userId },
      include: cardSummaryInclude,
    });
    logActivity({ actorId: ctx.userId, boardId: ctx.boardId, cardId: card.id, action: 'card.create', meta: { title, listId } });
    await invalidateBoardStats(ctx.boardId);
    return toCardSummary(card);
  },

  async detail(id: string, boardId: string) {
    const c = await prisma.card.findUnique({
      where: { id },
      include: {
        createdBy: { select: userSelect },
        members: { include: { user: { select: userSelect } }, orderBy: { createdAt: 'asc' } },
        labels: { include: { label: true } },
        checklists: { orderBy: { position: 'asc' }, include: { items: { orderBy: { position: 'asc' } } } },
        comments: { orderBy: { createdAt: 'desc' }, include: { user: { select: userSelect } } },
        attachments: { orderBy: { createdAt: 'desc' }, include: { uploadedBy: { select: userSelect } } },
      },
    });
    if (!c) throw notFound('Card');
    return {
      id: c.id,
      listId: c.listId,
      boardId,
      title: c.title,
      description: c.description,
      dueDate: c.dueDate ? c.dueDate.toISOString() : null,
      priority: c.priority,
      position: c.position,
      isArchived: c.isArchived,
      createdBy: toUser(c.createdBy),
      members: c.members.map((m) => toUser(m.user)),
      labels: c.labels.map((l) => toLabel(l.label)),
      checklists: c.checklists.map((cl) => ({
        id: cl.id,
        title: cl.title,
        position: cl.position,
        items: cl.items.map((i) => ({ id: i.id, content: i.content, isCompleted: i.isCompleted, position: i.position })),
      })),
      comments: c.comments.map((cm) => ({
        id: cm.id,
        content: cm.content,
        createdAt: cm.createdAt.toISOString(),
        updatedAt: cm.updatedAt.toISOString(),
        user: toUser(cm.user),
      })),
      attachments: c.attachments.map((a) => ({
        id: a.id,
        fileName: a.fileName,
        size: a.size,
        mimeType: a.mimeType,
        createdAt: a.createdAt.toISOString(),
        uploadedBy: toUser(a.uploadedBy),
      })),
    };
  },

  async update(
    ctx: Ctx,
    id: string,
    data: { title?: string; description?: string | null; dueDate?: string | null; priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT' },
  ) {
    const { dueDate, ...rest } = data;
    await prisma.card.update({
      where: { id },
      data: { ...rest, ...(dueDate !== undefined ? { dueDate: dueDate === null ? null : new Date(dueDate) } : {}) },
    });
    logActivity({ actorId: ctx.userId, boardId: ctx.boardId, cardId: id, action: 'card.update', meta: { fields: Object.keys(data) } });
    await invalidateBoardStats(ctx.boardId);
    return summary(id);
  },

  async move(ctx: Ctx, id: string, input: { toListId: string; prevId?: string | null; nextId?: string | null }) {
    const [card, target] = await Promise.all([
      prisma.card.findUniqueOrThrow({ where: { id }, select: { listId: true } }),
      prisma.list.findUnique({ where: { id: input.toListId }, select: { boardId: true, isArchived: true } }),
    ]);
    if (!target || target.boardId !== ctx.boardId || target.isArchived) {
      throw new AppError('VALIDATION_ERROR', 'toListId must be an active list on the same board');
    }
    const siblings = await prisma.card.findMany({
      where: { listId: input.toListId, isArchived: false, id: { not: id } },
      select: { id: true, position: true },
    });
    const position = positionBetweenIds(siblings, input.prevId, input.nextId);
    await prisma.card.update({ where: { id }, data: { listId: input.toListId, position } });
    logActivity({
      actorId: ctx.userId,
      boardId: ctx.boardId,
      cardId: id,
      action: 'card.move',
      meta: { fromListId: card.listId, toListId: input.toListId },
    });
    await invalidateBoardStats(ctx.boardId);
    return summary(id);
  },

  async archive(ctx: Ctx, id: string, isArchived: boolean) {
    await prisma.card.update({ where: { id }, data: { isArchived } });
    logActivity({ actorId: ctx.userId, boardId: ctx.boardId, cardId: id, action: 'card.update', meta: { isArchived } });
    await invalidateBoardStats(ctx.boardId);
    return summary(id);
  },

  async remove(ctx: Ctx, id: string) {
    const card = await prisma.card.delete({ where: { id }, select: { title: true } });
    logActivity({ actorId: ctx.userId, boardId: ctx.boardId, action: 'card.delete', meta: { cardId: id, title: card.title } });
    await invalidateBoardStats(ctx.boardId);
  },

  async addMember(ctx: Ctx & { workspaceId: string }, id: string, userId: string) {
    const wm = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: ctx.workspaceId, userId } },
    });
    if (!wm) throw new AppError('VALIDATION_ERROR', 'User must be a member of this board');
    await prisma.cardMember.upsert({
      where: { cardId_userId: { cardId: id, userId } },
      create: { cardId: id, userId },
      update: {},
    });
  },

  async removeMember(id: string, userId: string) {
    if (!isUuid(userId)) throw notFound('Member');
    await prisma.cardMember.deleteMany({ where: { cardId: id, userId } });
  },

  async addLabel(ctx: Ctx, id: string, labelId: string) {
    const label = await prisma.label.findUnique({ where: { id: labelId }, select: { boardId: true } });
    if (!label || label.boardId !== ctx.boardId) throw new AppError('VALIDATION_ERROR', 'Label must belong to the same board');
    await prisma.cardLabel.upsert({
      where: { cardId_labelId: { cardId: id, labelId } },
      create: { cardId: id, labelId },
      update: {},
    });
  },

  async removeLabel(id: string, labelId: string) {
    if (!isUuid(labelId)) throw notFound('Label');
    await prisma.cardLabel.deleteMany({ where: { cardId: id, labelId } });
  },
};
