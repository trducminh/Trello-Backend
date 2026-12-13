import { Router } from 'express';
import { noContent, ok } from '../../lib/http.js';
import { param } from '../../middlewares/access.js';
import { currentUserId, requireSuperAdmin } from '../../middlewares/auth.js';
import { pageQuery, updateUserSchema } from './admin.schema.js';
import { adminService } from './admin.service.js';

// Mounted behind requireAuth in app.ts.
export const adminRouter = Router();
adminRouter.use(requireSuperAdmin);

adminRouter.get('/stats', async (_req, res) => {
  ok(res, await adminService.stats());
});

adminRouter.get('/users', async (req, res) => {
  ok(res, await adminService.users(pageQuery.parse(req.query)));
});

adminRouter.patch('/users/:id', async (req, res) => {
  const { isActive } = updateUserSchema.parse(req.body);
  ok(res, await adminService.setActive(currentUserId(req), param(req), isActive));
});

adminRouter.get('/workspaces', async (req, res) => {
  ok(res, await adminService.workspaces(pageQuery.parse(req.query)));
});

adminRouter.delete('/workspaces/:id', async (req, res) => {
  await adminService.deleteWorkspace(currentUserId(req), param(req));
  noContent(res);
});
