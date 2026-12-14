import type { AuditEntity, BoardRole, SystemRole, WorkspaceRole } from '@prisma/client';
import type { AuditAction, snapshotOf } from '../lib/audit.js';

declare global {
  namespace Express {
    interface Request {
      auth?: { userId: string; systemRole: SystemRole; jti: string; exp: number };
      workspaceAccess?: { workspaceId: string; role: WorkspaceRole };
      boardAccess?: { boardId: string; cardId?: string; workspaceId: string; role: BoardRole; workspaceRole: WorkspaceRole };
      audit?: {
        action: AuditAction;
        entityType: AuditEntity;
        entityId: string | null;
        before: Awaited<ReturnType<typeof snapshotOf>>;
        /** Claimed identity on routes without a session (login). */
        actorEmail?: string;
      };
    }
  }
}

export {};
