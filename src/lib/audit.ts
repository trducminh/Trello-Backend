import type { AuditEntity, AuditResult, Prisma } from '@prisma/client';
import { excerpt } from './activity.js';
import { logger } from './logger.js';
import { prisma } from './prisma.js';

export const AUDIT_ACTIONS = [
  'auth.login',
  'auth.logout',
  'auth.password_changed',
  'auth.password_reset',
  'user.registered',
  'user.updated',
  'user.locked',
  'user.disabled',
  'user.activated',
  'user.role_changed',
  'user.reset_sent',
  'workspace.created',
  'workspace.updated',
  'workspace.deleted',
  'workspace.member_added',
  'workspace.member_role_changed',
  'workspace.member_removed',
  'board.created',
  'board.updated',
  'board.archived',
  'board.deleted',
  'board.member_role_changed',
  'card.created',
  'card.updated',
  'card.archived',
  'card.deleted',
  'card.member_added',
  'card.member_removed',
  'support.created',
  'support.updated',
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

type Snapshot = Record<string, string | number | boolean | null>;
type Changes = Record<string, { from: Snapshot[string]; to: Snapshot[string] }>;

/** Audited fields only: never add secrets (password hash, tokens) here. */
export async function snapshotOf(entity: AuditEntity, id: string): Promise<Snapshot | null> {
  const where = { id };
  switch (entity) {
    case 'USER':
      return prisma.user.findFirst({
        where,
        select: { fullName: true, email: true, systemRole: true, restriction: true, restrictionReason: true },
      });
    case 'WORKSPACE':
      return prisma.workspace.findFirst({ where, select: { name: true, description: true } });
    case 'BOARD':
      return prisma.board.findFirst({ where, select: { name: true, description: true, background: true, isArchived: true } });
    case 'CARD': {
      const c = await prisma.card.findFirst({
        where,
        select: { title: true, description: true, dueDate: true, priority: true, isArchived: true },
      });
      return c && { ...c, dueDate: c.dueDate?.toISOString() ?? null };
    }
    case 'SUPPORT':
      return prisma.supportTicket.findFirst({ where, select: { title: true, status: true, priority: true, assigneeId: true } });
  }
}

export const snapshotName = (s: Snapshot | null | undefined) => {
  const name = s?.name ?? s?.title ?? s?.fullName;
  return name == null ? null : String(name);
};

const short = (v: Snapshot[string]) => (typeof v === 'string' ? excerpt(v) : v);

export function diffSnapshots(before: Snapshot, after: Snapshot): Changes {
  const changes: Changes = {};
  for (const key of Object.keys(after)) {
    if (before[key] !== after[key]) changes[key] = { from: short(before[key] ?? null), to: short(after[key]) };
  }
  return changes;
}

export interface AuditEntry {
  actorId?: string | null;
  actorEmail?: string | null;
  action: AuditAction;
  entityType: AuditEntity;
  entityId?: string | null;
  entityName?: string | null;
  result?: AuditResult;
  ip?: string | null;
  meta?: Prisma.InputJsonObject;
}

/** Never rejects: a failed audit entry must not fail the operation it describes. */
export async function writeAudit({ actorId, actorEmail, ...entry }: AuditEntry) {
  try {
    const where = actorId ? { id: actorId } : actorEmail ? { email: actorEmail } : null;
    const actor = where && (await prisma.user.findFirst({ where, select: { id: true, fullName: true, email: true } }));
    await prisma.auditLog.create({
      data: {
        ...entry,
        actorId: actor?.id ?? actorId ?? null,
        actorName: actor?.fullName ?? null,
        actorEmail: actor?.email ?? actorEmail ?? null,
        meta: entry.meta ?? {},
      },
    });
  } catch (err) {
    logger.warn({ err, action: entry.action }, 'audit log write failed');
  }
}
