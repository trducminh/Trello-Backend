import { Router } from 'express';
import { notFound, ok } from '../../lib/http.js';
import { uploadSingle } from '../../lib/upload.js';
import { isUuid, param } from '../../middlewares/access.js';
import { auditAs, auditSuccess } from '../../middlewares/audit.js';
import { currentUserId, requireAuth } from '../../middlewares/auth.js';
import { updateMeSchema } from './users.schema.js';
import { usersService } from './users.service.js';

export const usersRouter = Router();

usersRouter.get('/me', requireAuth, async (req, res) => {
  ok(res, await usersService.me(currentUserId(req)));
});

usersRouter.patch('/me', requireAuth, auditAs('user.updated', 'USER', { target: false }), async (req, res) => {
  const user = await usersService.updateMe(currentUserId(req), updateMeSchema.parse(req.body));
  await auditSuccess(req, { entityId: user.id, meta: { fields: ['fullName'] } });
  ok(res, user);
});

usersRouter.post('/me/avatar', requireAuth, auditAs('user.updated', 'USER', { target: false }), uploadSingle, async (req, res) => {
  const user = await usersService.uploadAvatar(currentUserId(req), req.file);
  await auditSuccess(req, { entityId: user.id, meta: { fields: ['avatar'] } });
  ok(res, user);
});

usersRouter.get('/me/recent-cards', requireAuth, async (req, res) => {
  ok(res, await usersService.recentCards(currentUserId(req)));
});

usersRouter.get('/:id/avatar', async (req, res) => {
  if (!isUuid(param(req))) throw notFound('Avatar');
  const { stream, contentType, size } = await usersService.avatarStream(param(req));
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Length', String(size));
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  stream.on('error', () => res.destroy());
  stream.pipe(res);
});
