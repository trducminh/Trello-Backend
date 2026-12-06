import { Router } from 'express';
import { noContent, ok } from '../../lib/http.js';
import { boardAccessOf, loadBoardAccess, loadWorkspaceAccess, workspaceAccessOf, param } from '../../middlewares/access.js';
import { currentUserId } from '../../middlewares/auth.js';
import { boardStats } from '../stats/stats.service.js';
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

boardsRouter.post('/workspaces/:id/boards', loadWorkspaceAccess(), async (req, res) => {
  const data = createBoardSchema.parse(req.body);
  ok(res, await boardsService.create(workspaceAccessOf(req).workspaceId, currentUserId(req), data), 201);
});

boardsRouter.get('/boards/:id', loadBoardAccess('board'), async (req, res) => {
  const { boardId, role } = boardAccessOf(req);
  ok(res, await boardsService.get(boardId, role));
});

boardsRouter.patch('/boards/:id', loadBoardAccess('board', { admin: true }), async (req, res) => {
  ok(res, await boardsService.update(boardAccessOf(req).boardId, updateBoardSchema.parse(req.body)));
});

boardsRouter.patch('/boards/:id/archive', loadBoardAccess('board', { admin: true }), async (req, res) => {
  ok(res, await boardsService.update(boardAccessOf(req).boardId, archiveSchema.parse(req.body)));
});

boardsRouter.delete('/boards/:id', loadBoardAccess('board', { admin: true }), async (req, res) => {
  await boardsService.remove(boardAccessOf(req).boardId);
  noContent(res);
});

boardsRouter.put('/boards/:id/members/:userId', loadBoardAccess('board', { admin: true }), async (req, res) => {
  const { boardId, workspaceId } = boardAccessOf(req);
  const { role } = boardMemberSchema.parse(req.body);
  ok(res, await boardsService.setMemberRole(boardId, workspaceId, param(req, 'userId'), role));
});

boardsRouter.get('/boards/:id/cards/search', loadBoardAccess('board'), async (req, res) => {
  ok(res, await boardsService.search(boardAccessOf(req).boardId, searchQuery.parse(req.query)));
});

boardsRouter.get('/boards/:id/stats', loadBoardAccess('board'), async (req, res) => {
  ok(res, await boardStats(boardAccessOf(req).boardId));
});
