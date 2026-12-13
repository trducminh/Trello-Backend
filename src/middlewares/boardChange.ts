import type { Request } from 'express';
import { emitBoardChanged, type BoardChange } from '../lib/realtime.js';
import { boardAccessOf } from './access.js';
import { currentUserId } from './auth.js';

/** Broadcasts a board mutation; call after the write has succeeded. */
export function broadcast(req: Request, entity: BoardChange['entity'], action: BoardChange['action'], entityId: string, cardId?: string) {
  const access = boardAccessOf(req);
  emitBoardChanged({ boardId: access.boardId, entity, action, entityId, cardId: cardId ?? access.cardId, actorId: currentUserId(req) });
}
