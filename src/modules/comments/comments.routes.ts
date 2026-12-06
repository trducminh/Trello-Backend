import { Router } from 'express';
import { noContent, ok } from '../../lib/http.js';
import { boardAccessOf, loadBoardAccess, param } from '../../middlewares/access.js';
import { currentUserId } from '../../middlewares/auth.js';
import { commentSchema } from './comments.schema.js';
import { commentsService } from './comments.service.js';

// Mounted behind requireAuth in app.ts.
export const commentsRouter = Router();

commentsRouter.post('/cards/:id/comments', loadBoardAccess('card'), async (req, res) => {
  const { content } = commentSchema.parse(req.body);
  const ctx = { userId: currentUserId(req), boardId: boardAccessOf(req).boardId };
  ok(res, await commentsService.create(ctx, param(req), content), 201);
});

commentsRouter.patch('/comments/:id', loadBoardAccess('comment'), async (req, res) => {
  const { content } = commentSchema.parse(req.body);
  ok(res, await commentsService.update(param(req), currentUserId(req), content));
});

commentsRouter.delete('/comments/:id', loadBoardAccess('comment'), async (req, res) => {
  await commentsService.remove(param(req), currentUserId(req));
  noContent(res);
});
