import { Router } from 'express';
import { noContent, ok } from '../../lib/http.js';
import { emitBoardDeleted } from '../../lib/realtime.js';
import { boardAccessOf, loadBoardAccess, loadWorkspaceAccess, workspaceAccessOf, param } from '../../middlewares/access.js';
import { auditAs, auditSuccess } from '../../middlewares/audit.js';
import { currentUserId } from '../../middlewares/auth.js';
import { broadcast } from '../../middlewares/boardChange.js';
import { boardStats } from '../stats/stats.service.js';
import { workloadCardsQuery, workloadService } from '../stats/workload.service.js';
import {
  archiveSchema,
  boardMemberSchema,
  createBoardSchema,
  listBoardsQuery,
  searchQuery,
  updateBoardSchema,
} from './boards.schema.js';
import { boardsService } from './boards.service.js';

// Mounted behind requireAuth in app.ts.
export const boardsRouter = Router();

boardsRouter.get('/workspaces/:id/boards', loadWorkspaceAccess(), async (req, res) => {
  const { archived } = listBoardsQuery.parse(req.query);
  ok(res, await boardsService.listForWorkspace(workspaceAccessOf(req).workspaceId, archived));
});

boardsRouter.post('/workspaces/:id/boards', auditAs('board.created', 'BOARD', { target: false }), loadWorkspaceAccess(), async (req, res) => {
  const data = createBoardSchema.parse(req.body);
  const board = await boardsService.create(workspaceAccessOf(req).workspaceId, currentUserId(req), data);
  await auditSuccess(req, { entityId: board.id });
  ok(res, board, 201);
});

boardsRouter.get('/boards/:id', loadBoardAccess('board'), async (req, res) => {
  const { boardId, role } = boardAccessOf(req);
  ok(res, await boardsService.get(boardId, role));
});

boardsRouter.patch('/boards/:id', auditAs('board.updated', 'BOARD'), loadBoardAccess('board', { admin: true }), async (req, res) => {
  const { boardId } = boardAccessOf(req);
  const board = await boardsService.update(boardId, currentUserId(req), updateBoardSchema.parse(req.body));
  broadcast(req, 'board', 'updated', boardId);
  await auditSuccess(req);
  ok(res, board);
});

boardsRouter.patch('/boards/:id/archive', auditAs('board.archived', 'BOARD'), loadBoardAccess('board', { admin: true }), async (req, res) => {
  const { boardId } = boardAccessOf(req);
  const board = await boardsService.update(boardId, currentUserId(req), archiveSchema.parse(req.body));
  broadcast(req, 'board', 'archived', boardId);
  await auditSuccess(req);
  ok(res, board);
});

boardsRouter.delete('/boards/:id', auditAs('board.deleted', 'BOARD'), loadBoardAccess('board', { admin: true }), async (req, res) => {
  const { boardId } = boardAccessOf(req);
  await boardsService.remove(boardId);
  emitBoardDeleted(boardId, currentUserId(req));
  await auditSuccess(req);
  noContent(res);
});

boardsRouter.put('/boards/:id/members/:userId', auditAs('board.member_role_changed', 'BOARD'), loadBoardAccess('board', { admin: true }), async (req, res) => {
  const { boardId, workspaceId } = boardAccessOf(req);
  const { role } = boardMemberSchema.parse(req.body);
  const member = await boardsService.setMemberRole(boardId, workspaceId, param(req, 'userId'), role);
  broadcast(req, 'member', 'updated', member.userId);
  await auditSuccess(req, { meta: { userId: member.userId, member: member.email, role: member.role } });
  ok(res, member);
});

boardsRouter.get('/boards/:id/archived', loadBoardAccess('board'), async (req, res) => {
  ok(res, await boardsService.archivedItems(boardAccessOf(req).boardId));
});

boardsRouter.get('/boards/:id/cards/search', loadBoardAccess('board'), async (req, res) => {
  ok(res, await boardsService.search(boardAccessOf(req).boardId, searchQuery.parse(req.query)));
});

boardsRouter.get('/boards/:id/stats', loadBoardAccess('board'), async (req, res) => {
  ok(res, await boardStats(boardAccessOf(req).boardId));
});

boardsRouter.get('/boards/:id/workload', loadBoardAccess('board'), async (req, res) => {
  const { boardId, workspaceId } = boardAccessOf(req);
  ok(res, await workloadService.summary({ workspaceId, boardId }));
});

boardsRouter.get('/boards/:id/workload/cards', loadBoardAccess('board'), async (req, res) => {
  const { boardId, workspaceId } = boardAccessOf(req);
  const { memberId } = workloadCardsQuery.parse(req.query);
  ok(res, await workloadService.cards({ workspaceId, boardId }, memberId));
});
