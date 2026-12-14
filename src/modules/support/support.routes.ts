import { Router, type Request } from 'express';
import { ok } from '../../lib/http.js';
import { sendDownload, uploadSingle } from '../../lib/upload.js';
import { param } from '../../middlewares/access.js';
import { auditAs, auditSuccess } from '../../middlewares/audit.js';
import { currentUserId } from '../../middlewares/auth.js';
import { attachmentQuery, createTicketSchema, myTicketsQuery, replySchema } from './support.schema.js';
import { supportService, type Viewer } from './support.service.js';

const viewer = (req: Request): Viewer => ({ userId: currentUserId(req), isAdmin: req.auth?.systemRole === 'SUPER_ADMIN' });

// Mounted behind requireAuth in app.ts. Ticket routes serve both the requester and super admins.
export const supportRouter = Router();

supportRouter.get('/tickets', async (req, res) => {
  ok(res, await supportService.listMine(currentUserId(req), myTicketsQuery.parse(req.query)));
});

supportRouter.post('/tickets', auditAs('support.created', 'SUPPORT', { target: false }), async (req, res) => {
  const ticket = await supportService.create(currentUserId(req), createTicketSchema.parse(req.body));
  await auditSuccess(req, { entityId: ticket.id });
  ok(res, ticket, 201);
});

supportRouter.get('/tickets/:id', async (req, res) => {
  ok(res, await supportService.detail(viewer(req), param(req)));
});

supportRouter.post('/tickets/:id/messages', async (req, res) => {
  ok(res, await supportService.reply(viewer(req), param(req), replySchema.parse(req.body)), 201);
});

supportRouter.post('/tickets/:id/attachments', uploadSingle, async (req, res) => {
  const { messageId } = attachmentQuery.parse(req.query);
  ok(res, await supportService.attach(viewer(req), param(req), messageId, req.file), 201);
});

supportRouter.get('/attachments/:id/download', async (req, res) => {
  const { stream, attachment } = await supportService.download(viewer(req), param(req));
  sendDownload(res, stream, attachment);
});
