import type { NextFunction, Request, Response } from 'express';
import type { BoardRole, WorkspaceRole } from '@prisma/client';
import { AppError, forbidden, notFound } from '../lib/http.js';
import { prisma } from '../lib/prisma.js';
import { currentUserId } from './auth.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);

export const canManageWorkspace = (role: WorkspaceRole | null | undefined) => role === 'OWNER' || role === 'ADMIN';

/** Effective board role: workspace OWNER/ADMIN are always board ADMIN; non workspace members have no access. */
export function effectiveBoardRole(
  workspaceRole: WorkspaceRole | null | undefined,
  boardMemberRole: BoardRole | null | undefined,
): BoardRole | null {
  if (!workspaceRole) return null;
  if (canManageWorkspace(workspaceRole) || boardMemberRole === 'ADMIN') return 'ADMIN';
  return 'MEMBER';
}

export type BoardSource = 'board' | 'list' | 'card' | 'label' | 'comment' | 'checklist' | 'item' | 'attachment';

const cardBoard = { list: { select: { boardId: true } } } as const;

/** Resolves the board (and card, for card-level sources) that an entity belongs to. */
export async function resolveBoardRef(source: BoardSource, id: string): Promise<{ boardId: string; cardId?: string } | null> {
  const select = { card: { select: { id: true, ...cardBoard } } } as const;
  const ofCard = (card: { id: string; list: { boardId: string } } | undefined | null) =>
    card ? { boardId: card.list.boardId, cardId: card.id } : null;
  switch (source) {
    case 'board': {
      const board = await prisma.board.findUnique({ where: { id }, select: { id: true } });
      return board && { boardId: board.id };
    }
    case 'list':
      return prisma.list.findUnique({ where: { id }, select: { boardId: true } });
    case 'label':
      return prisma.label.findUnique({ where: { id }, select: { boardId: true } });
    case 'card':
      return ofCard(await prisma.card.findUnique({ where: { id }, ...select.card }));
    case 'comment':
      return ofCard((await prisma.comment.findUnique({ where: { id }, select }))?.card);
    case 'checklist':
      return ofCard((await prisma.checklist.findUnique({ where: { id }, select }))?.card);
    case 'attachment':
      return ofCard((await prisma.attachment.findUnique({ where: { id }, select }))?.card);
    case 'item':
      return ofCard(
        (await prisma.checklistItem.findUnique({ where: { id }, select: { checklist: { select } } }))?.checklist.card,
      );
  }
}

export async function getBoardAccess(userId: string, boardId: string) {
  const board = await prisma.board.findUnique({ where: { id: boardId }, select: { id: true, workspaceId: true } });
  if (!board) throw notFound('Board');
  const [wm, bm] = await Promise.all([
    prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: board.workspaceId, userId } },
      select: { role: true },
    }),
    prisma.boardMember.findUnique({ where: { boardId_userId: { boardId, userId } }, select: { role: true } }),
  ]);
  const role = effectiveBoardRole(wm?.role, bm?.role);
  if (!role || !wm) throw forbidden('You are not a member of this board');
  return { boardId, workspaceId: board.workspaceId, role, workspaceRole: wm.role };
}

/** Loads board access from `req.params[param]` interpreted as a `source` id. */
export function loadBoardAccess(source: BoardSource, opts: { admin?: boolean; param?: string } = {}) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.params[opts.param ?? 'id'];
    if (!isUuid(id)) throw notFound();
    const ref = await resolveBoardRef(source, id);
    if (!ref) throw notFound();
    const access = await getBoardAccess(currentUserId(req), ref.boardId);
    if (opts.admin && access.role !== 'ADMIN') throw forbidden('Board admin role required');
    req.boardAccess = { ...access, cardId: ref.cardId };
    next();
  };
}

export async function getWorkspaceRole(userId: string, workspaceId: string) {
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true } });
  if (!ws) throw notFound('Workspace');
  const m = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: { role: true },
  });
  if (!m) throw forbidden('You are not a member of this workspace');
  return m.role;
}

export function loadWorkspaceAccess(opts: { manage?: boolean; owner?: boolean } = {}) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.params.id;
    if (!isUuid(id)) throw notFound('Workspace');
    const role = await getWorkspaceRole(currentUserId(req), id);
    if (opts.owner && role !== 'OWNER') throw forbidden('Only the workspace owner can do this');
    if (opts.manage && !canManageWorkspace(role)) throw forbidden('Workspace admin role required');
    req.workspaceAccess = { workspaceId: id, role };
    next();
  };
}

export const boardAccessOf = (req: Request) => {
  if (!req.boardAccess) throw new AppError('INTERNAL', 'Board access not loaded');
  return req.boardAccess;
};

export const workspaceAccessOf = (req: Request) => {
  if (!req.workspaceAccess) throw new AppError('INTERNAL', 'Workspace access not loaded');
  return req.workspaceAccess;
};

export const param = (req: Request, name = 'id') => String(req.params[name]);
