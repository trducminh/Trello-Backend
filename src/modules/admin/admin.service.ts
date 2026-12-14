import type { Prisma, SystemRole } from '@prisma/client';
import { toUser, userSelect } from '../../lib/dto.js';
import { AppError, forbidden, notFound } from '../../lib/http.js';
import { prisma } from '../../lib/prisma.js';
import { disconnectUser } from '../../lib/realtime.js';
import { isUuid } from '../../middlewares/access.js';
import { invalidateUserAuthCache } from '../../middlewares/auth.js';
import { sendPasswordReset } from '../auth/auth.service.js';
import { workspacesService } from '../workspaces/workspaces.service.js';
import type { AuditQuery, UpdateStatus, UsersQuery } from './admin.schema.js';

const adminUserSelect = {
  ...userSelect,
  isActive: true,
  restriction: true,
  lastLoginAt: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

type AdminUserRow = Prisma.UserGetPayload<{ select: typeof adminUserSelect }>;

const accountStatus = (u: Pick<AdminUserRow, 'isActive' | 'restriction'>) => (u.isActive ? 'ACTIVE' : (u.restriction ?? 'DISABLED'));

const toAdminUser = (u: AdminUserRow) => ({
  ...toUser(u),
  status: accountStatus(u),
  lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
  createdAt: u.createdAt.toISOString(),
});

const between = (from?: Date, to?: Date) => (from || to ? { gte: from, lt: to } : undefined);

const toAuditDto = (a: Prisma.AuditLogGetPayload<object>) => ({ ...a, createdAt: a.createdAt.toISOString() });

async function getUserOrThrow(id: string) {
  const user = isUuid(id) ? await prisma.user.findUnique({ where: { id }, select: adminUserSelect }) : null;
  if (!user) throw notFound('User');
  return user;
}

/**
 * Runs a change that may take super admin access away from `id`.
 * The lock serialises such changes, so two admins cannot remove each other and leave the system without any.
 */
function guardingLastAdmin<T>(id: string, change: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('super_admins'))`;
    const others = await tx.user.count({ where: { systemRole: 'SUPER_ADMIN', isActive: true, id: { not: id } } });
    if (others === 0) throw new AppError('CONFLICT', 'The last active super admin must keep access');
    return change(tx);
  });
}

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

  async users({ q, page, pageSize, status, role, from, to }: UsersQuery) {
    const where: Prisma.UserWhereInput = { systemRole: role, createdAt: between(from, to) };
    if (q) where.OR = [{ email: { contains: q, mode: 'insensitive' } }, { fullName: { contains: q, mode: 'insensitive' } }];
    if (status) where.isActive = status === 'ACTIVE';
    if (status && status !== 'ACTIVE') where.restriction = status;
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

  async userDetail(id: string) {
    const base = await getUserOrThrow(id);
    const [extra, history] = await Promise.all([
      prisma.user.findUniqueOrThrow({
        where: { id },
        select: {
          emailVerified: true,
          lockedUntil: true,
          restrictionReason: true,
          restrictedAt: true,
          unrestrictedAt: true,
          restrictedBy: { select: userSelect },
          workspaceMembers: { orderBy: { createdAt: 'asc' }, select: { role: true, workspace: { select: { id: true, name: true } } } },
          _count: { select: { createdBoards: true, createdCards: true, cardMembers: true } },
        },
      }),
      prisma.auditLog.findMany({
        where: { entityType: 'USER', entityId: id, action: { in: ['user.locked', 'user.disabled', 'user.activated'] }, result: 'SUCCESS' },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
    ]);
    return {
      ...toAdminUser(base),
      emailVerified: extra.emailVerified,
      // Automatic lockout after failed logins, only while still in force.
      lockedUntil: extra.lockedUntil && extra.lockedUntil > new Date() ? extra.lockedUntil.toISOString() : null,
      restriction: base.isActive
        ? null
        : {
            reason: extra.restrictionReason,
            at: extra.restrictedAt?.toISOString() ?? null,
            by: extra.restrictedBy && toUser(extra.restrictedBy),
          },
      unrestrictedAt: extra.unrestrictedAt?.toISOString() ?? null,
      workspaces: extra.workspaceMembers.map((m) => ({ ...m.workspace, role: m.role })),
      counts: { boardsCreated: extra._count.createdBoards, cardsCreated: extra._count.createdCards, cardsAssigned: extra._count.cardMembers },
      history: history.map(toAuditDto),
    };
  },

  async setStatus(actorId: string, id: string, input: UpdateStatus) {
    const user = await getUserOrThrow(id);
    if (id === actorId) throw forbidden('You cannot change the status of your own account');
    if (accountStatus(user) === input.status) throw new AppError('CONFLICT', 'The account already has this status');

    if (input.status === 'ACTIVE') {
      const updated = await prisma.user.update({
        where: { id },
        data: { isActive: true, restriction: null, restrictionReason: null, unrestrictedAt: new Date() },
        select: adminUserSelect,
      });
      await invalidateUserAuthCache(id);
      return toAdminUser(updated);
    }

    const updated = await guardingLastAdmin(id, async (tx) => {
      await tx.refreshToken.deleteMany({ where: { userId: id } });
      return tx.user.update({
        where: { id },
        data: {
          isActive: false,
          restriction: input.status,
          restrictionReason: input.reason,
          restrictedAt: new Date(),
          restrictedById: actorId,
          tokenVersion: { increment: 1 },
        },
        select: adminUserSelect,
      });
    });
    await invalidateUserAuthCache(id);
    disconnectUser(id);
    return toAdminUser(updated);
  },

  async setRole(actorId: string, id: string, systemRole: SystemRole) {
    const user = await getUserOrThrow(id);
    if (id === actorId) throw forbidden('You cannot change your own role');
    if (user.systemRole === systemRole) throw new AppError('CONFLICT', 'The account already has this role');
    if (systemRole === 'SUPER_ADMIN' && !user.isActive) throw new AppError('CONFLICT', 'Reactivate the account first');
    const change = (tx: Prisma.TransactionClient) => tx.user.update({ where: { id }, data: { systemRole }, select: adminUserSelect });
    const updated = systemRole === 'USER' ? await guardingLastAdmin(id, change) : await change(prisma);
    await invalidateUserAuthCache(id);
    return toAdminUser(updated);
  },

  async sendPasswordReset(id: string) {
    const user = await getUserOrThrow(id);
    if (!user.isActive) throw new AppError('CONFLICT', 'Reactivate the account first');
    await sendPasswordReset(user);
  },

  async auditLogs({ q, page, pageSize, from, to, ...filters }: AuditQuery) {
    const where: Prisma.AuditLogWhereInput = { ...filters, createdAt: between(from, to) };
    if (q) where.OR = [{ actorEmail: { contains: q, mode: 'insensitive' } }, { actorName: { contains: q, mode: 'insensitive' } }];
    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.auditLog.count({ where }),
    ]);
    return { items: items.map(toAuditDto), total };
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
