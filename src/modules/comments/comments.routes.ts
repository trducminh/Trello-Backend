import { Router } from 'express';
import { noContent, ok } from '../../lib/http.js';
import { boardAccessOf, loadBoardAccess, param } from '../../middlewares/access.js';
import { currentUserId } from '../../middlewares/auth.js';
import { broadcast } from '../../middlewares/boardChange.js';
import { commentSchema } from './comments.schema.js';
import { commentsService } from './comments.service.js';

// Mounted behind requireAuth in app.ts.
export const commentsRouter = Router();

commentsRouter.post('/cards/:id/comments', loadBoardAccess('card'), async (req, res) => {
  const { content } = commentSchema.parse(req.body);
  const ctx = { userId: currentUserId(req), boardId: boardAccessOf(req).boardId };
  const comment = await commentsService.create(ctx, param(req), content);
  broadcast(req, 'comment', 'created', comment.id);
  ok(res, comment, 201);
});

commentsRouter.patch('/comments/:id', loadBoardAccess('comment'), async (req, res) => {
  const { content } = commentSchema.parse(req.body);
  const comment = await commentsService.update(param(req), currentUserId(req), content);
  broadcast(req, 'comment', 'updated', comment.id);
  ok(res, comment);
});

commentsRouter.delete('/comments/:id', loadBoardAccess('comment'), async (req, res) => {
  await commentsService.remove(param(req), currentUserId(req));
  broadcast(req, 'comment', 'deleted', param(req));
  noContent(res);
});
