import type { BoardRole, SystemRole, WorkspaceRole } from '@prisma/client';

declare global {
  namespace Express {
    interface Request {
      auth?: { userId: string; systemRole: SystemRole; jti: string; exp: number };
      workspaceAccess?: { workspaceId: string; role: WorkspaceRole };
      boardAccess?: { boardId: string; cardId?: string; workspaceId: string; role: BoardRole; workspaceRole: WorkspaceRole };
    }
  }
}

export {};
