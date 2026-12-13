import type { Prisma } from '@prisma/client';
import { toUser, userSelect } from '../../lib/dto.js';
import { AppError, notFound } from '../../lib/http.js';
import { prisma } from '../../lib/prisma.js';
import { disconnectUser } from '../../lib/realtime.js';
import { isUuid } from '../../middlewares/access.js';
import { invalidateUserAuthCache } from '../../middlewares/auth.js';
import { workspacesService } from '../workspaces/workspaces.service.js';

const adminUserSelect = { ...userSelect, isActive: true, createdAt: true } satisfies Prisma.UserSelect;

const toAdminUser = (u: Prisma.UserGetPayload<{ select: typeof adminUserSelect }>) => ({
  ...toUser(u),
  isActive: u.isActive,
  createdAt: u.createdAt.toISOString(),
});

interface PageQuery {
  q?: string;
  page: number;
  pageSize: number;
}

export const adminService = {
  async stats() {
    const [users, workspaces, boards, cards] = await Promise.all([
      prisma.user.count(),
      prisma.workspace.count(),
      prisma.board.count(),
      prisma.card.count(),
    ]);
    return { users, workspaces, boards, cards };
  },

  async users({ q, page, pageSize }: PageQuery) {
    const where: Prisma.UserWhereInput = q
      ? { OR: [{ email: { contains: q, mode: 'insensitive' } }, { fullName: { contains: q, mode: 'insensitive' } }] }
      : {};
    const [items, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: adminUserSelect,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.user.count({ where }),
    ]);
    return { items: items.map(toAdminUser), total };
  },

  async setActive(actorId: string, id: string, isActive: boolean) {
    if (!isUuid(id)) throw notFound('User');
    if (id === actorId && !isActive) throw new AppError('VALIDATION_ERROR', 'You cannot disable your own account');
    const user = await prisma.user.update({
      where: { id },
      data: isActive ? { isActive } : { isActive, tokenVersion: { increment: 1 } },
      select: adminUserSelect,
    });
    if (!isActive) await prisma.refreshToken.deleteMany({ where: { userId: id } });
    await invalidateUserAuthCache(id);
    if (!isActive) disconnectUser(id);
    return toAdminUser(user);
  },

  async workspaces({ q, page, pageSize }: PageQuery) {
    const where: Prisma.WorkspaceWhereInput = q ? { name: { contains: q, mode: 'insensitive' } } : {};
    const [items, total] = await Promise.all([
      prisma.workspace.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { owner: { select: userSelect }, _count: { select: { members: true, boards: true } } },
      }),
      prisma.workspace.count({ where }),
    ]);
    return {
      items: items.map((w) => ({
        id: w.id,
        name: w.name,
        owner: toUser(w.owner),
        memberCount: w._count.members,
        boardCount: w._count.boards,
        createdAt: w.createdAt.toISOString(),
      })),
      total,
    };
  },

  async deleteWorkspace(actorId: string, id: string) {
    if (!isUuid(id)) throw notFound('Workspace');
    await workspacesService.remove(id, actorId);
  },
};
