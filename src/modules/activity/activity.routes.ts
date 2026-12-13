import { Router } from 'express';
import { ok } from '../../lib/http.js';
import { pageQuery } from '../../lib/pagination.js';
import { boardAccessOf, loadBoardAccess, param } from '../../middlewares/access.js';
import { activityService } from './activity.service.js';

// Mounted behind requireAuth in app.ts.
export const activityRouter = Router();

activityRouter.get('/boards/:id/activity', loadBoardAccess('board'), async (req, res) => {
  ok(res, await activityService.list({ boardId: boardAccessOf(req).boardId }, pageQuery.parse(req.query)));
});

activityRouter.get('/cards/:id/activity', loadBoardAccess('card'), async (req, res) => {
  ok(res, await activityService.list({ cardId: param(req) }, pageQuery.parse(req.query)));
});
