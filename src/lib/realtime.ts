import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { getBoardAccess, isUuid } from '../middlewares/access.js';
import { authenticateToken } from '../middlewares/auth.js';
import { AppError } from './http.js';
import { logger } from './logger.js';

export interface BoardChange {
  boardId: string;
  entity: 'board' | 'list' | 'card' | 'label' | 'member' | 'comment' | 'checklist' | 'attachment';
  action: 'created' | 'updated' | 'moved' | 'deleted' | 'archived';
  entityId: string;
  cardId?: string;
  actorId: string;
}

// jwt verification tolerates 30s of clock skew; drop the socket only once the token is really rejected.
const EXPIRY_GRACE_SEC = 31;
const boardRoom = (id: string) => `board:${id}`;
const userRoom = (id: string) => `user:${id}`;

// Stays null in tests and scripts, where every emit is a no-op.
let io: Server | null = null;

const errorCode = (err: unknown) => (err instanceof AppError ? err.code : 'INTERNAL');

export function initRealtime(server: HttpServer) {
  io = new Server(server, { path: '/api/socket.io', cors: { origin: env.SOCKET_CORS_ORIGINS }, serveClient: false });

  io.use(async (socket, next) => {
    try {
      const token: unknown = socket.handshake.auth.token;
      const auth = await authenticateToken(typeof token === 'string' ? token : null);
      socket.data.userId = auth.userId;
      socket.data.exp = auth.exp;
      next();
    } catch (err) {
      if (!(err instanceof AppError)) logger.error({ err }, 'socket handshake failed');
      next(new Error(errorCode(err)));
    }
  });

  io.on('connection', (socket) => {
    const userId: string = socket.data.userId;
    void socket.join(userRoom(userId));

    // The client reconnects with a renewed token, which re-runs the revocation checks.
    const ttl = (socket.data.exp + EXPIRY_GRACE_SEC) * 1000 - Date.now();
    const expiry = setTimeout(() => socket.disconnect(true), Math.max(0, ttl));
    socket.on('disconnect', () => clearTimeout(expiry));

    socket.on('board:join', async (payload: unknown, ack?: unknown) => {
      const reply = (res: { ok: true } | { ok: false; code: string }) => {
        if (typeof ack === 'function') ack(res);
      };
      try {
        const boardId = (payload as { boardId?: unknown } | null)?.boardId;
        if (!isUuid(boardId)) throw new AppError('NOT_FOUND');
        await getBoardAccess(userId, boardId);
        await socket.join(boardRoom(boardId));
        reply({ ok: true });
      } catch (err) {
        if (!(err instanceof AppError)) logger.error({ err }, 'board:join failed');
        reply({ ok: false, code: errorCode(err) });
      }
    });

    socket.on('board:leave', (payload: unknown) => {
      const boardId = (payload as { boardId?: unknown } | null)?.boardId;
      if (isUuid(boardId)) void socket.leave(boardRoom(boardId));
    });
  });
}

export function closeRealtime() {
  io?.disconnectSockets(true);
}

export function emitBoardChanged(change: BoardChange) {
  io?.to(boardRoom(change.boardId)).emit('board:changed', change);
}

export function emitBoardDeleted(boardId: string, actorId: string) {
  io?.to(boardRoom(boardId)).emit('board:deleted', { boardId, actorId });
  io?.in(boardRoom(boardId)).socketsLeave(boardRoom(boardId));
}

export function emitNotification(userId: string, notification: unknown) {
  io?.to(userRoom(userId)).emit('notification:new', notification);
}

export function removeFromBoards(userId: string, boardIds: string[]) {
  if (boardIds.length) io?.in(userRoom(userId)).socketsLeave(boardIds.map(boardRoom));
}

export function disconnectUser(userId: string) {
  io?.in(userRoom(userId)).disconnectSockets(true);
}
