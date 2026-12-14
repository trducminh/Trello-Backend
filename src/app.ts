import cookieParser from 'cookie-parser';
import express, { Router } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { buildOpenApi } from './docs/openapi.js';
import { ok } from './lib/http.js';
import { logger } from './lib/logger.js';
import { requireAuth } from './middlewares/auth.js';
import { errorHandler, notFoundHandler } from './middlewares/error.js';
import { apiLimiter } from './middlewares/rateLimit.js';
import { activityRouter } from './modules/activity/activity.routes.js';
import { adminRouter } from './modules/admin/admin.routes.js';
import { attachmentsRouter } from './modules/attachments/attachments.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { boardsRouter } from './modules/boards/boards.routes.js';
import { cardsRouter } from './modules/cards/cards.routes.js';
import { checklistsRouter } from './modules/checklists/checklists.routes.js';
import { commentsRouter } from './modules/comments/comments.routes.js';
import { labelsRouter } from './modules/labels/labels.routes.js';
import { listsRouter } from './modules/lists/lists.routes.js';
import { notificationsRouter } from './modules/notifications/notifications.routes.js';
import { supportRouter } from './modules/support/support.routes.js';
import { usersRouter } from './modules/users/users.routes.js';
import { workspacesRouter } from './modules/workspaces/workspaces.routes.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  if (process.env.APP_ENV !== 'test') {
    app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/api/health' } }));
  }

  app.get('/api/health', (_req, res) => ok(res, { status: 'ok' }));
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(buildOpenApi()));
  app.get('/api/openapi.json', (_req, res) => {
    res.json(buildOpenApi());
  });

  app.use('/api', apiLimiter);
  app.use('/api/auth', authRouter);
  app.use('/api/users', usersRouter);

  const protectedApi = Router();
  protectedApi.use(requireAuth);
  protectedApi.use('/workspaces', workspacesRouter);
  protectedApi.use('/admin', adminRouter);
  protectedApi.use('/notifications', notificationsRouter);
  protectedApi.use('/support', supportRouter);
  protectedApi.use(activityRouter);
  protectedApi.use(boardsRouter);
  protectedApi.use(labelsRouter);
  protectedApi.use(listsRouter);
  protectedApi.use(cardsRouter);
  protectedApi.use(commentsRouter);
  protectedApi.use(checklistsRouter);
  protectedApi.use(attachmentsRouter);
  app.use('/api', protectedApi);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
