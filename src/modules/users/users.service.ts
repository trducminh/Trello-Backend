import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { toUser, userSelect } from '../../lib/dto.js';
import { AppError, notFound } from '../../lib/http.js';
import { logger } from '../../lib/logger.js';
import { bucket, minio } from '../../lib/minio.js';
import { prisma } from '../../lib/prisma.js';

const RECENT_CARDS = 8;

export const usersService = {
  async me(userId: string) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: userSelect });
    if (!user) throw notFound('User');
    return toUser(user);
  },

  async updateMe(userId: string, data: { fullName: string }) {
    return toUser(await prisma.user.update({ where: { id: userId }, data, select: userSelect }));
  },

  /** Cards the user acted on most recently, limited to active cards they can still open. */
  async recentCards(userId: string) {
    const rows = await prisma.activityLog.groupBy({
      by: ['cardId'],
      where: {
        actorId: userId,
        card: {
          isArchived: false,
          list: { isArchived: false, board: { isArchived: false, workspace: { members: { some: { userId } } } } },
        },
      },
      _max: { createdAt: true },
      orderBy: { _max: { createdAt: 'desc' } },
      take: RECENT_CARDS,
    });
    const ids = rows.flatMap((r) => r.cardId ?? []);
    const cards = await prisma.card.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        title: true,
        dueDate: true,
        list: { select: { name: true, isDone: true, board: { select: { id: true, name: true, background: true } } } },
      },
    });
    const byId = new Map(cards.map((c) => [c.id, c]));
    return ids.flatMap((id) => {
      const c = byId.get(id);
      if (!c) return [];
      const { board, ...list } = c.list;
      return { id, title: c.title, dueDate: c.dueDate?.toISOString() ?? null, list, board };
    });
  },

  async uploadAvatar(userId: string, file: Express.Multer.File | undefined) {
    if (!file) throw new AppError('VALIDATION_ERROR', 'Missing file field "file"');
    if (!file.mimetype.startsWith('image/')) throw new AppError('VALIDATION_ERROR', 'Avatar must be an image');
    const old = await prisma.user.findUnique({ where: { id: userId }, select: { avatarKey: true } });
    const key = `avatars/${userId}/${randomUUID()}`;
    await minio.putObject(bucket, key, file.buffer, file.size, { 'Content-Type': file.mimetype });
    const user = await prisma.user.update({ where: { id: userId }, data: { avatarKey: key }, select: userSelect });
    if (old?.avatarKey) {
      minio.removeObject(bucket, old.avatarKey).catch((err) => logger.warn({ err }, 'old avatar cleanup failed'));
    }
    return toUser(user);
  },

  async avatarStream(userId: string): Promise<{ stream: Readable; contentType: string; size: number }> {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { avatarKey: true } });
    if (!user?.avatarKey) throw notFound('Avatar');
    const stat = await minio.statObject(bucket, user.avatarKey);
    const stream = await minio.getObject(bucket, user.avatarKey);
    const contentType = (stat.metaData?.['content-type'] as string | undefined) ?? 'application/octet-stream';
    return { stream, contentType, size: stat.size };
  },
};
