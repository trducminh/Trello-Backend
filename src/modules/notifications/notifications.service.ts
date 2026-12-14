import type { Prisma, TicketStatus } from '@prisma/client';
import { excerpt } from '../../lib/activity.js';
import { toUser, userSelect } from '../../lib/dto.js';
import { notFound } from '../../lib/http.js';
import { logger } from '../../lib/logger.js';
import { newestFirst, olderThan, toPage, type PageQuery } from '../../lib/pagination.js';
import { prisma } from '../../lib/prisma.js';
import { emitNotification } from '../../lib/realtime.js';

const include = {
  actor: { select: userSelect },
  board: { select: { id: true, name: true } },
  card: { select: { id: true, title: true } },
  ticket: { select: { id: true, code: true, title: true } },
} satisfies Prisma.NotificationInclude;

const shape = (n: Prisma.NotificationGetPayload<{ include: typeof include }>) => ({
  id: n.id,
  type: n.type,
  createdAt: n.createdAt.toISOString(),
  readAt: n.readAt ? n.readAt.toISOString() : null,
  actor: n.actor ? toUser(n.actor) : null,
  board: n.board,
  card: n.card,
  ticket: n.ticket,
  data: n.data,
});

/** Stores and pushes notifications. Rows whose dedupeKey already exists are skipped. Returns the number created. */
async function notify(data: Prisma.NotificationCreateManyInput[]) {
  if (data.length === 0) return 0;
  const created = await prisma.notification.createManyAndReturn({ data, skipDuplicates: true, select: { id: true } });
  if (created.length === 0) return 0;
  const rows = await prisma.notification.findMany({ where: { id: { in: created.map((c) => c.id) } }, include });
  for (const n of rows) emitNotification(n.userId, shape(n));
  return created.length;
}

/** Notifications are best effort: they must not fail the mutation that triggered them. */
async function safely(fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (err) {
    logger.warn({ err }, 'notification failed');
  }
}

interface Ctx {
  userId: string;
  boardId: string;
}

export const notificationsService = {
  async list(userId: string, { cursor, limit, unreadOnly }: PageQuery & { unreadOnly: boolean }) {
    const [rows, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where: { userId, ...(unreadOnly ? { readAt: null } : {}), ...olderThan(cursor) },
        orderBy: newestFirst,
        take: limit + 1,
        include,
      }),
      this.unreadCount(userId),
    ]);
    return { ...toPage(rows, limit, shape), unreadCount };
  },

  unreadCount(userId: string) {
    return prisma.notification.count({ where: { userId, readAt: null } });
  },

  async markRead(userId: string, id: string) {
    await prisma.notification.updateMany({ where: { id, userId, readAt: null }, data: { readAt: new Date() } });
    const n = await prisma.notification.findFirst({ where: { id, userId }, include });
    if (!n) throw notFound('Notification');
    return shape(n);
  },

  async markAllRead(userId: string) {
    const { count } = await prisma.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });
    return count;
  },

  async cardAssigned(ctx: Ctx, cardId: string, assigneeId: string) {
    if (assigneeId === ctx.userId) return;
    await safely(() => notify([{ type: 'CARD_ASSIGNED', userId: assigneeId, actorId: ctx.userId, boardId: ctx.boardId, cardId }]));
  },

  async commentAdded(ctx: Ctx, cardId: string, content: string) {
    await safely(async () => {
      const card = await prisma.card.findUnique({
        where: { id: cardId },
        select: {
          createdById: true,
          members: { select: { userId: true } },
          list: { select: { board: { select: { workspaceId: true } } } },
        },
      });
      if (!card) return;
      const ids = new Set([card.createdById, ...card.members.map((m) => m.userId)]);
      ids.delete(ctx.userId);
      // The card creator may have left the workspace since.
      const recipients = await prisma.workspaceMember.findMany({
        where: { workspaceId: card.list.board.workspaceId, userId: { in: [...ids] } },
        select: { userId: true },
      });
      await notify(
        recipients.map(({ userId }) => ({
          type: 'COMMENT_ADDED' as const,
          userId,
          actorId: ctx.userId,
          boardId: ctx.boardId,
          cardId,
          data: { excerpt: excerpt(content) },
        })),
      );
    });
  },

  async supportUpdate(actorId: string, ticket: { id: string; userId: string }, update: { excerpt?: string; status?: TicketStatus }) {
    if (ticket.userId === actorId) return;
    const data: Prisma.NotificationCreateManyInput[] = [];
    const base = { userId: ticket.userId, actorId, ticketId: ticket.id };
    if (update.excerpt !== undefined) data.push({ ...base, type: 'SUPPORT_REPLY', data: { excerpt: excerpt(update.excerpt) } });
    if (update.status) data.push({ ...base, type: 'SUPPORT_STATUS', data: { status: update.status } });
    await safely(() => notify(data));
  },

  /** Once per (card, member, dueDate): the dedupeKey makes repeated runs idempotent. */
  async dueSoon(now = new Date()) {
    const cards = await prisma.card.findMany({
      where: {
        dueDate: { gt: now, lte: new Date(now.getTime() + 24 * 3600 * 1000) },
        isArchived: false,
        list: { isDone: false, isArchived: false, board: { isArchived: false } },
        members: { some: {} },
      },
      select: { id: true, dueDate: true, members: { select: { userId: true } }, list: { select: { boardId: true } } },
    });
    return notify(
      cards.flatMap((c) => {
        const dueDate = c.dueDate!.toISOString();
        return c.members.map(({ userId }) => ({
          type: 'DUE_SOON' as const,
          userId,
          boardId: c.list.boardId,
          cardId: c.id,
          data: { dueDate },
          dedupeKey: `due:${c.id}:${userId}:${dueDate}`,
        }));
      }),
    );
  },
};
