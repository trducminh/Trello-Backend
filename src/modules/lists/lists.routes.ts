import { Router, type Request } from 'express';
import { noContent, ok } from '../../lib/http.js';
import { boardAccessOf, loadBoardAccess, param } from '../../middlewares/access.js';
import { currentUserId } from '../../middlewares/auth.js';
import { broadcast } from '../../middlewares/boardChange.js';
import { archiveListSchema, createListSchema, moveListSchema, updateListSchema } from './lists.schema.js';
import { listsService } from './lists.service.js';

const ctx = (req: Request) => ({ userId: currentUserId(req), boardId: boardAccessOf(req).boardId });

// Mounted behind requireAuth in app.ts.
export const listsRouter = Router();

listsRouter.post('/boards/:id/lists', loadBoardAccess('board'), async (req, res) => {
  const { name } = createListSchema.parse(req.body);
  const list = await listsService.create(ctx(req), name);
  broadcast(req, 'list', 'created', list.id);
  ok(res, list, 201);
});

listsRouter.patch('/lists/:id', loadBoardAccess('list'), async (req, res) => {
  const list = await listsService.update(ctx(req), param(req), updateListSchema.parse(req.body));
  broadcast(req, 'list', 'updated', list.id);
  ok(res, list);
});

listsRouter.patch('/lists/:id/move', loadBoardAccess('list'), async (req, res) => {
  const { prevId, nextId } = moveListSchema.parse(req.body);
  const list = await listsService.move(ctx(req), param(req), prevId, nextId);
  broadcast(req, 'list', 'moved', list.id);
  ok(res, list);
});

listsRouter.patch('/lists/:id/archive', loadBoardAccess('list'), async (req, res) => {
  const { isArchived } = archiveListSchema.parse(req.body);
  const list = await listsService.archive(ctx(req), param(req), isArchived);
  broadcast(req, 'list', 'archived', list.id);
  ok(res, list);
});

listsRouter.delete('/lists/:id', loadBoardAccess('list'), async (req, res) => {
  await listsService.remove(param(req), boardAccessOf(req).boardId);
  broadcast(req, 'list', 'deleted', param(req));
  noContent(res);
});
