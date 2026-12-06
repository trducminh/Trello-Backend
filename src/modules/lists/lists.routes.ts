import { Router } from 'express';
import { noContent, ok } from '../../lib/http.js';
import { boardAccessOf, loadBoardAccess, param } from '../../middlewares/access.js';
import { archiveListSchema, createListSchema, moveListSchema, updateListSchema } from './lists.schema.js';
import { listsService } from './lists.service.js';

// Mounted behind requireAuth in app.ts.
export const listsRouter = Router();

listsRouter.post('/boards/:id/lists', loadBoardAccess('board'), async (req, res) => {
  const { name } = createListSchema.parse(req.body);
  ok(res, await listsService.create(boardAccessOf(req).boardId, name), 201);
});

listsRouter.patch('/lists/:id', loadBoardAccess('list'), async (req, res) => {
  ok(res, await listsService.update(param(req), boardAccessOf(req).boardId, updateListSchema.parse(req.body)));
});

listsRouter.patch('/lists/:id/move', loadBoardAccess('list'), async (req, res) => {
  const { prevId, nextId } = moveListSchema.parse(req.body);
  ok(res, await listsService.move(param(req), boardAccessOf(req).boardId, prevId, nextId));
});

listsRouter.patch('/lists/:id/archive', loadBoardAccess('list'), async (req, res) => {
  const { isArchived } = archiveListSchema.parse(req.body);
  ok(res, await listsService.archive(param(req), boardAccessOf(req).boardId, isArchived));
});

listsRouter.delete('/lists/:id', loadBoardAccess('list'), async (req, res) => {
  await listsService.remove(param(req), boardAccessOf(req).boardId);
  noContent(res);
});
