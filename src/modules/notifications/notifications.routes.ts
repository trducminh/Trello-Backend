import { Router } from 'express';
import { z } from 'zod';
import { notFound, ok } from '../../lib/http.js';
import { pageQuery } from '../../lib/pagination.js';
import { isUuid, param } from '../../middlewares/access.js';
import { currentUserId } from '../../middlewares/auth.js';
import { notificationsService } from './notifications.service.js';

const listQuery = pageQuery.extend({
  unreadOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

// Mounted behind requireAuth in app.ts.
export const notificationsRouter = Router();

notificationsRouter.get('/', async (req, res) => {
  ok(res, await notificationsService.list(currentUserId(req), listQuery.parse(req.query)));
});

notificationsRouter.get('/unread-count', async (req, res) => {
  ok(res, { count: await notificationsService.unreadCount(currentUserId(req)) });
});

notificationsRouter.post('/read-all', async (req, res) => {
  ok(res, { count: await notificationsService.markAllRead(currentUserId(req)) });
});

notificationsRouter.patch('/:id/read', async (req, res) => {
  if (!isUuid(param(req))) throw notFound('Notification');
  ok(res, await notificationsService.markRead(currentUserId(req), param(req)));
});
