import { Router, type Request } from 'express';
import { noContent, ok } from '../../lib/http.js';
import { boardAccessOf, loadBoardAccess, param } from '../../middlewares/access.js';
import { auditAs, auditSuccess } from '../../middlewares/audit.js';
import { currentUserId } from '../../middlewares/auth.js';
import { broadcast } from '../../middlewares/boardChange.js';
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

cardsRouter.post('/lists/:id/cards', auditAs('card.created', 'CARD', { target: false }), loadBoardAccess('list'), async (req, res) => {
  const { title } = createCardSchema.parse(req.body);
  const card = await cardsService.create(ctx(req), param(req), title);
  broadcast(req, 'card', 'created', card.id, card.id);
  await auditSuccess(req, { entityId: card.id });
  ok(res, card, 201);
});

cardsRouter.get('/cards/:id', loadBoardAccess('card'), async (req, res) => {
  ok(res, await cardsService.detail(param(req), boardAccessOf(req).boardId));
});

cardsRouter.patch('/cards/:id', auditAs('card.updated', 'CARD'), loadBoardAccess('card'), async (req, res) => {
  const card = await cardsService.update(ctx(req), param(req), updateCardSchema.parse(req.body));
  broadcast(req, 'card', 'updated', card.id);
  await auditSuccess(req);
  ok(res, card);
});

cardsRouter.patch('/cards/:id/move', loadBoardAccess('card'), async (req, res) => {
  const card = await cardsService.move(ctx(req), param(req), moveCardSchema.parse(req.body));
  broadcast(req, 'card', 'moved', card.id);
  ok(res, card);
});

cardsRouter.patch('/cards/:id/archive', auditAs('card.archived', 'CARD'), loadBoardAccess('card'), async (req, res) => {
  const { isArchived } = archiveCardSchema.parse(req.body);
  const card = await cardsService.archive(ctx(req), param(req), isArchived);
  broadcast(req, 'card', 'archived', card.id);
  await auditSuccess(req);
  ok(res, card);
});

cardsRouter.delete('/cards/:id', auditAs('card.deleted', 'CARD'), loadBoardAccess('card'), async (req, res) => {
  await cardsService.remove(ctx(req), param(req));
  broadcast(req, 'card', 'deleted', param(req));
  await auditSuccess(req);
  noContent(res);
});

cardsRouter.post('/cards/:id/members', auditAs('card.member_added', 'CARD'), loadBoardAccess('card'), async (req, res) => {
  const { userId } = cardMemberSchema.parse(req.body);
  await cardsService.addMember(ctx(req), param(req), userId);
  broadcast(req, 'card', 'updated', param(req));
  await auditSuccess(req, { meta: { userId } });
  noContent(res);
});

cardsRouter.delete('/cards/:id/members/:userId', auditAs('card.member_removed', 'CARD'), loadBoardAccess('card'), async (req, res) => {
  await cardsService.removeMember(ctx(req), param(req), param(req, 'userId'));
  broadcast(req, 'card', 'updated', param(req));
  await auditSuccess(req, { meta: { userId: param(req, 'userId') } });
  noContent(res);
});

cardsRouter.post('/cards/:id/labels', loadBoardAccess('card'), async (req, res) => {
  const { labelId } = cardLabelSchema.parse(req.body);
  await cardsService.addLabel(ctx(req), param(req), labelId);
  broadcast(req, 'card', 'updated', param(req));
  noContent(res);
});

cardsRouter.delete('/cards/:id/labels/:labelId', loadBoardAccess('card'), async (req, res) => {
  await cardsService.removeLabel(param(req), param(req, 'labelId'));
  broadcast(req, 'card', 'updated', param(req));
  noContent(res);
});
