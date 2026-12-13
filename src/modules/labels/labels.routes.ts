import { Router } from 'express';
import { noContent, ok } from '../../lib/http.js';
import { boardAccessOf, loadBoardAccess, param } from '../../middlewares/access.js';
import { broadcast } from '../../middlewares/boardChange.js';
import { createLabelSchema, updateLabelSchema } from './labels.schema.js';
import { labelsService } from './labels.service.js';

// Mounted behind requireAuth in app.ts.
export const labelsRouter = Router();

labelsRouter.get('/boards/:id/labels', loadBoardAccess('board'), async (req, res) => {
  ok(res, await labelsService.list(boardAccessOf(req).boardId));
});

labelsRouter.post('/boards/:id/labels', loadBoardAccess('board'), async (req, res) => {
  const label = await labelsService.create(boardAccessOf(req).boardId, createLabelSchema.parse(req.body));
  broadcast(req, 'label', 'created', label.id);
  ok(res, label, 201);
});

labelsRouter.patch('/labels/:id', loadBoardAccess('label'), async (req, res) => {
  const label = await labelsService.update(param(req), updateLabelSchema.parse(req.body));
  broadcast(req, 'label', 'updated', label.id);
  ok(res, label);
});

labelsRouter.delete('/labels/:id', loadBoardAccess('label'), async (req, res) => {
  await labelsService.remove(param(req));
  broadcast(req, 'label', 'deleted', param(req));
  noContent(res);
});
