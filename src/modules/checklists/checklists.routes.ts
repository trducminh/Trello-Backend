import { Router } from 'express';
import { noContent, ok } from '../../lib/http.js';
import { boardAccessOf, loadBoardAccess, param } from '../../middlewares/access.js';
import { currentUserId } from '../../middlewares/auth.js';
import { broadcast } from '../../middlewares/boardChange.js';
import { checklistSchema, createItemSchema, updateItemSchema } from './checklists.schema.js';
import { checklistsService } from './checklists.service.js';

// Mounted behind requireAuth in app.ts.
export const checklistsRouter = Router();

checklistsRouter.post('/cards/:id/checklists', loadBoardAccess('card'), async (req, res) => {
  const { title } = checklistSchema.parse(req.body);
  const checklist = await checklistsService.create(param(req), title);
  broadcast(req, 'checklist', 'created', checklist.id);
  ok(res, checklist, 201);
});

checklistsRouter.patch('/checklists/:id', loadBoardAccess('checklist'), async (req, res) => {
  const { title } = checklistSchema.parse(req.body);
  const checklist = await checklistsService.update(param(req), title);
  broadcast(req, 'checklist', 'updated', checklist.id);
  ok(res, checklist);
});

checklistsRouter.delete('/checklists/:id', loadBoardAccess('checklist'), async (req, res) => {
  await checklistsService.remove(param(req));
  broadcast(req, 'checklist', 'deleted', param(req));
  noContent(res);
});

checklistsRouter.post('/checklists/:id/items', loadBoardAccess('checklist'), async (req, res) => {
  const { content } = createItemSchema.parse(req.body);
  const item = await checklistsService.addItem(param(req), content);
  broadcast(req, 'checklist', 'updated', param(req));
  ok(res, item, 201);
});

checklistsRouter.patch('/checklist-items/:id', loadBoardAccess('item'), async (req, res) => {
  const { boardId, cardId } = boardAccessOf(req);
  const ctx = { userId: currentUserId(req), boardId, cardId };
  const { checklistId, ...item } = await checklistsService.updateItem(ctx, param(req), updateItemSchema.parse(req.body));
  broadcast(req, 'checklist', 'updated', checklistId);
  ok(res, item);
});

checklistsRouter.delete('/checklist-items/:id', loadBoardAccess('item'), async (req, res) => {
  const { checklistId } = await checklistsService.removeItem(param(req));
  broadcast(req, 'checklist', 'updated', checklistId);
  noContent(res);
});
