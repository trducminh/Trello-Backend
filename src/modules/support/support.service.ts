import type { Prisma, TicketStatus } from '@prisma/client';
import { toUser, userSelect } from '../../lib/dto.js';
import { AppError, forbidden, notFound } from '../../lib/http.js';
import { bucket, minio } from '../../lib/minio.js';
import { prisma } from '../../lib/prisma.js';
import { storeUpload } from '../../lib/upload.js';
import { isUuid } from '../../middlewares/access.js';
import { notificationsService } from '../notifications/notifications.service.js';
import type { CreateTicket, NextStatus, TicketsQuery, UpdateTicket } from './support.schema.js';

export interface Viewer {
  userId: string;
  isAdmin: boolean;
}

const ticketInclude = {
  user: { select: userSelect },
  assignee: { select: userSelect },
  messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { isStaff: true } },
} satisfies Prisma.SupportTicketInclude;

type TicketRow = Prisma.SupportTicketGetPayload<{ include: { user: typeof ticketInclude.user; assignee: typeof ticketInclude.assignee } }>;

const shapeTicket = (t: TicketRow, lastMessage?: { isStaff: boolean }) => ({
  id: t.id,
  code: t.code,
  title: t.title,
  type: t.type,
  priority: t.priority,
  status: t.status,
  createdAt: t.createdAt.toISOString(),
  resolvedAt: t.resolvedAt?.toISOString() ?? null,
  user: toUser(t.user),
  assignee: t.assignee && toUser(t.assignee),
  /** The requester wrote last, so support owes them an answer. */
  needsReply: t.status !== 'RESOLVED' && !lastMessage?.isStaff,
});

const attachmentSelect = { id: true, messageId: true, fileName: true, size: true, mimeType: true } satisfies Prisma.SupportAttachmentSelect;

async function getTicket(viewer: Viewer, id: string) {
  const ticket = isUuid(id) ? await prisma.supportTicket.findUnique({ where: { id } }) : null;
  // Same answer for missing and foreign tickets, so ids cannot be probed.
  if (!ticket || (ticket.userId !== viewer.userId && !viewer.isAdmin)) throw notFound('Ticket');
  return ticket;
}

const statusData = (status: TicketStatus) => ({ status, resolvedAt: status === 'RESOLVED' ? new Date() : null });

/** A staff reply picks up a pending ticket; a requester's reply resumes a waiting or resolved one. */
export function statusAfterReply(current: TicketStatus, isStaff: boolean): TicketStatus {
  if (isStaff) return current === 'PENDING' ? 'IN_PROGRESS' : current;
  return current === 'PENDING' ? 'PENDING' : 'IN_PROGRESS';
}

function ticketSearch({ q, status, priority, type }: Omit<TicketsQuery, 'page' | 'pageSize'>): Prisma.SupportTicketWhereInput {
  const where: Prisma.SupportTicketWhereInput = { status, priority, type };
  if (q) {
    const contains = { contains: q, mode: 'insensitive' as const };
    const code = /^#?(\d{1,9})$/.exec(q);
    where.OR = [{ title: contains }, { user: { fullName: contains } }, { user: { email: contains } }];
    if (code) where.OR.push({ code: Number(code[1]) });
  }
  return where;
}

async function listWhere(where: Prisma.SupportTicketWhereInput, page: number, pageSize: number) {
  const [items, total] = await Promise.all([
    prisma.supportTicket.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: ticketInclude,
    }),
    prisma.supportTicket.count({ where }),
  ]);
  return { items: items.map((t) => shapeTicket(t, t.messages[0])), total };
}

export const supportService = {
  listMine: (userId: string, q: { status?: TicketStatus; page: number; pageSize: number }) =>
    listWhere({ userId, status: q.status }, q.page, q.pageSize),

  listAll: ({ page, pageSize, ...filters }: TicketsQuery) => listWhere(ticketSearch(filters), page, pageSize),

  async stats() {
    const [groups, avg] = await Promise.all([
      prisma.supportTicket.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.$queryRaw<{ seconds: number | null }[]>`
        SELECT EXTRACT(EPOCH FROM AVG("resolvedAt" - "createdAt"))::float8 AS seconds
        FROM "SupportTicket" WHERE "resolvedAt" IS NOT NULL`,
    ]);
    const counts: Record<TicketStatus, number> = { PENDING: 0, IN_PROGRESS: 0, WAITING: 0, RESOLVED: 0 };
    for (const g of groups) counts[g.status] = g._count._all;
    return { counts, avgResolutionSeconds: avg[0]?.seconds ?? null };
  },

  async create(userId: string, data: CreateTicket) {
    return shapeTicket(await prisma.supportTicket.create({ data: { ...data, userId }, include: ticketInclude }));
  },

  async detail(viewer: Viewer, id: string) {
    await getTicket(viewer, id);
    const t = await prisma.supportTicket.findUniqueOrThrow({
      where: { id },
      include: {
        user: ticketInclude.user,
        assignee: ticketInclude.assignee,
        messages: { orderBy: { createdAt: 'asc' }, include: { author: { select: userSelect } } },
        attachments: { orderBy: { createdAt: 'asc' }, select: attachmentSelect },
      },
    });
    return {
      ...shapeTicket(t, t.messages.at(-1)),
      description: t.description,
      attachments: t.attachments.filter((a) => !a.messageId),
      messages: t.messages.map((m) => ({
        id: m.id,
        content: m.content,
        isStaff: m.isStaff,
        createdAt: m.createdAt.toISOString(),
        author: toUser(m.author),
        attachments: t.attachments.filter((a) => a.messageId === m.id),
      })),
    };
  },

  async reply(viewer: Viewer, id: string, { content, status }: { content: string; status?: NextStatus }) {
    const ticket = await getTicket(viewer, id);
    const isStaff = ticket.userId !== viewer.userId;
    if (status && !isStaff) throw forbidden('Only support staff can change the status');
    const next = status ?? statusAfterReply(ticket.status, isStaff);
    const changed = next !== ticket.status;
    const [message] = await prisma.$transaction([
      prisma.supportMessage.create({ data: { ticketId: id, authorId: viewer.userId, isStaff, content } }),
      prisma.supportTicket.update({
        where: { id },
        data: {
          updatedAt: new Date(),
          ...(changed ? statusData(next) : {}),
          ...(isStaff && !ticket.assigneeId ? { assigneeId: viewer.userId } : {}),
        },
      }),
    ]);
    if (isStaff) await notificationsService.supportUpdate(viewer.userId, ticket, { excerpt: content, status: changed ? next : undefined });
    return { id: message.id };
  },

  async update(adminId: string, id: string, { status, priority }: UpdateTicket) {
    const ticket = await getTicket({ userId: adminId, isAdmin: true }, id);
    const next = status && status !== ticket.status ? status : undefined;
    const updated = await prisma.supportTicket.update({
      where: { id },
      data: {
        priority,
        ...(next ? statusData(next) : {}),
        ...(next && !ticket.assigneeId ? { assigneeId: adminId } : {}),
      },
      include: ticketInclude,
    });
    if (next) await notificationsService.supportUpdate(adminId, ticket, { status: next });
    return shapeTicket(updated, updated.messages[0]);
  },

  async attach(viewer: Viewer, id: string, messageId: string | undefined, file: Express.Multer.File | undefined) {
    const ticket = await getTicket(viewer, id);
    if (messageId) {
      const message = await prisma.supportMessage.findFirst({ where: { id: messageId, ticketId: id, authorId: viewer.userId } });
      if (!message) throw new AppError('VALIDATION_ERROR', 'messageId must be one of your messages on this ticket');
    } else if (ticket.userId !== viewer.userId) {
      throw forbidden('Only the requester can attach files to the ticket itself');
    }
    const stored = await storeUpload(`support/${id}`, file);
    return prisma.supportAttachment.create({
      data: { ticketId: id, messageId, ...stored, uploadedById: viewer.userId },
      select: attachmentSelect,
    });
  },

  async download(viewer: Viewer, attachmentId: string) {
    const attachment = isUuid(attachmentId) ? await prisma.supportAttachment.findUnique({ where: { id: attachmentId } }) : null;
    if (!attachment) throw notFound('Attachment');
    await getTicket(viewer, attachment.ticketId);
    return { stream: await minio.getObject(bucket, attachment.objectKey), attachment };
  },
};
