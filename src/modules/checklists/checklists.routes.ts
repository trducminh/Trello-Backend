import { Router } from 'express';
import { noContent, ok } from '../../lib/http.js';
import { loadBoardAccess, param } from '../../middlewares/access.js';
import { checklistSchema, createItemSchema, updateItemSchema } from './checklists.schema.js';
import { checklistsService } from './checklists.service.js';

// Mounted behind requireAuth in app.ts.
export const checklistsRouter = Router();

checklistsRouter.post('/cards/:id/checklists', loadBoardAccess('card'), async (req, res) => {
  const { title } = checklistSchema.parse(req.body);
  ok(res, await checklistsService.create(param(req), title), 201);
});

checklistsRouter.patch('/checklists/:id', loadBoardAccess('checklist'), async (req, res) => {
  const { title } = checklistSchema.parse(req.body);
  ok(res, await checklistsService.update(param(req), title));
});

checklistsRouter.delete('/checklists/:id', loadBoardAccess('checklist'), async (req, res) => {
  await checklistsService.remove(param(req));
  noContent(res);
});

checklistsRouter.post('/checklists/:id/items', loadBoardAccess('checklist'), async (req, res) => {
  const { content } = createItemSchema.parse(req.body);
  ok(res, await checklistsService.addItem(param(req), content), 201);
});

checklistsRouter.patch('/checklist-items/:id', loadBoardAccess('item'), async (req, res) => {
  ok(res, await checklistsService.updateItem(param(req), updateItemSchema.parse(req.body)));
});

checklistsRouter.delete('/checklist-items/:id', loadBoardAccess('item'), async (req, res) => {
  await checklistsService.removeItem(param(req));
  noContent(res);
});
