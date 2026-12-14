import type { NextFunction, Request, Response } from 'express';
import type { AuditEntity, Prisma } from '@prisma/client';
import { diffSnapshots, snapshotName, snapshotOf, writeAudit, type AuditAction } from '../lib/audit.js';
import type { ErrorCode } from '../lib/http.js';
import { logger } from '../lib/logger.js';
import { isUuid } from './access.js';

/** Malformed requests never reached the operation, so they are noise rather than failed attempts. */
const IGNORED_FAILURES: ErrorCode[] = ['VALIDATION_ERROR', 'NOT_FOUND', 'RATE_LIMITED', 'PAYLOAD_TOO_LARGE'];

const safeSnapshot = (entity: AuditEntity, id: string) =>
  snapshotOf(entity, id).catch((err) => {
    logger.warn({ err }, 'audit snapshot failed');
    return null;
  });

/**
 * Declares the audited operation of a route; put it before the access checks so denied attempts are recorded.
 * Failures are written by the error handler, successes by `auditSuccess`.
 * `target: false` = the route's :id is not the audited entity (create routes).
 */
export function auditAs(action: AuditAction, entityType: AuditEntity, { target = true } = {}) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const id = target && isUuid(req.params.id) ? req.params.id : null;
    req.audit = { action, entityType, entityId: id, before: id ? await safeSnapshot(entityType, id) : null };
    next();
  };
}

export async function auditSuccess(
  req: Request,
  extra: { action?: AuditAction; entityId?: string; actorId?: string; meta?: Prisma.InputJsonObject } = {},
) {
  const a = req.audit;
  if (!a) return;
  const entityId = extra.entityId ?? a.entityId;
  const after = entityId ? await safeSnapshot(a.entityType, entityId) : null;
  const changes = a.before && after ? diffSnapshots(a.before, after) : {};
  await writeAudit({
    actorId: extra.actorId ?? req.auth?.userId,
    actorEmail: a.actorEmail,
    action: extra.action ?? a.action,
    entityType: a.entityType,
    entityId,
    entityName: snapshotName(a.before ?? after),
    ip: req.ip,
    meta: { ...(Object.keys(changes).length ? { changes } : {}), ...extra.meta },
  });
}

export async function auditFailure(req: Request, code: ErrorCode) {
  const a = req.audit;
  if (!a || IGNORED_FAILURES.includes(code)) return;
  await writeAudit({
    actorId: req.auth?.userId,
    actorEmail: a.actorEmail,
    action: a.action,
    entityType: a.entityType,
    entityId: a.entityId,
    entityName: snapshotName(a.before),
    result: 'FAILURE',
    ip: req.ip,
    meta: { code },
  });
}
