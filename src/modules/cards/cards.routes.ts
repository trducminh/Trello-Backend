import { Router, type Request } from 'express';
import { noContent, ok } from '../../lib/http.js';
import { boardAccessOf, loadBoardAccess, param } from '../../middlewares/access.js';
import { currentUserId } from '../../middlewares/auth.js';
import {
  archiveCardSchema,
  cardLabelSchema,
  cardMemberSchema,
  createCardSchema,
  moveCardSchema,
  updateCardSchema,
} from './cards.schema.js';
import { cardsService } from './cards.service.js';

const ctx = (req: Request) => {
  const a = boardAccessOf(req);
  return { userId: currentUserId(req), boardId: a.boardId, workspaceId: a.workspaceId };
};

// Mounted behind requireAuth in app.ts.
export const cardsRouter = Router();

cardsRouter.post('/lists/:id/cards', loadBoardAccess('list'), async (req, res) => {
  const { title } = createCardSchema.parse(req.body);
  ok(res, await cardsService.create(ctx(req), param(req), title), 201);
});

cardsRouter.get('/cards/:id', loadBoardAccess('card'), async (req, res) => {
  ok(res, await cardsService.detail(param(req), boardAccessOf(req).boardId));
});

cardsRouter.patch('/cards/:id', loadBoardAccess('card'), async (req, res) => {
  ok(res, await cardsService.update(ctx(req), param(req), updateCardSchema.parse(req.body)));
});

cardsRouter.patch('/cards/:id/move', loadBoardAccess('card'), async (req, res) => {
  ok(res, await cardsService.move(ctx(req), param(req), moveCardSchema.parse(req.body)));
});

cardsRouter.patch('/cards/:id/archive', loadBoardAccess('card'), async (req, res) => {
  const { isArchived } = archiveCardSchema.parse(req.body);
  ok(res, await cardsService.archive(ctx(req), param(req), isArchived));
});

cardsRouter.delete('/cards/:id', loadBoardAccess('card'), async (req, res) => {
  await cardsService.remove(ctx(req), param(req));
  noContent(res);
});

cardsRouter.post('/cards/:id/members', loadBoardAccess('card'), async (req, res) => {
  const { userId } = cardMemberSchema.parse(req.body);
  await cardsService.addMember(ctx(req), param(req), userId);
  noContent(res);
});

cardsRouter.delete('/cards/:id/members/:userId', loadBoardAccess('card'), async (req, res) => {
  await cardsService.removeMember(param(req), param(req, 'userId'));
  noContent(res);
});

cardsRouter.post('/cards/:id/labels', loadBoardAccess('card'), async (req, res) => {
  const { labelId } = cardLabelSchema.parse(req.body);
  await cardsService.addLabel(ctx(req), param(req), labelId);
  noContent(res);
});

cardsRouter.delete('/cards/:id/labels/:labelId', loadBoardAccess('card'), async (req, res) => {
  await cardsService.removeLabel(param(req), param(req, 'labelId'));
  noContent(res);
});
