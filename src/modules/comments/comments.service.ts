import { excerpt, logActivity } from '../../lib/activity.js';
import { toUser, userSelect } from '../../lib/dto.js';
import { forbidden, notFound } from '../../lib/http.js';
import { prisma } from '../../lib/prisma.js';
import { notificationsService } from '../notifications/notifications.service.js';

const include = { user: { select: userSelect } } as const;

const shape = (c: { id: string; content: string; createdAt: Date; updatedAt: Date; user: Parameters<typeof toUser>[0] }) => ({
  id: c.id,
  content: c.content,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
  user: toUser(c.user),
});

async function ownComment(id: string, userId: string) {
  const c = await prisma.comment.findUnique({ where: { id }, select: { userId: true } });
  if (!c) throw notFound('Comment');
  if (c.userId !== userId) throw forbidden('Only the author can modify this comment');
}

export const commentsService = {
  async create(ctx: { userId: string; boardId: string }, cardId: string, content: string) {
    const c = await prisma.comment.create({ data: { cardId, userId: ctx.userId, content }, include });
    await logActivity({
      actorId: ctx.userId,
      boardId: ctx.boardId,
      cardId,
      action: 'comment.created',
      meta: { commentId: c.id, excerpt: excerpt(content) },
    });
    await notificationsService.commentAdded(ctx, cardId, content);
    return shape(c);
  },

  async update(id: string, userId: string, content: string) {
    await ownComment(id, userId);
    return shape(await prisma.comment.update({ where: { id }, data: { content }, include }));
  },

  async remove(id: string, userId: string) {
    await ownComment(id, userId);
    await prisma.comment.delete({ where: { id } });
  },
};
