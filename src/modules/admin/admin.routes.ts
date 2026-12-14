import { Router } from 'express';
import { noContent, ok } from '../../lib/http.js';
import { param } from '../../middlewares/access.js';
import { auditAs, auditSuccess } from '../../middlewares/audit.js';
import { currentUserId, requireSuperAdmin } from '../../middlewares/auth.js';
import { ticketsQuery, updateTicketSchema } from '../support/support.schema.js';
import { supportService } from '../support/support.service.js';
import { analyticsQuery, auditQuery, pageQuery, updateRoleSchema, updateStatusSchema, usersQuery } from './admin.schema.js';
import { adminService } from './admin.service.js';
import { analytics } from './analytics.service.js';

const STATUS_ACTION = { ACTIVE: 'user.activated', LOCKED: 'user.locked', DISABLED: 'user.disabled' } as const;

// Mounted behind requireAuth in app.ts.
export const adminRouter = Router();
adminRouter.use(requireSuperAdmin);

adminRouter.get('/stats', async (_req, res) => {
  ok(res, await adminService.stats());
});

adminRouter.get('/analytics', async (req, res) => {
  ok(res, await analytics(analyticsQuery.parse(req.query)));
});

adminRouter.get('/audit-logs', async (req, res) => {
  ok(res, await adminService.auditLogs(auditQuery.parse(req.query)));
});

adminRouter.get('/users', async (req, res) => {
  ok(res, await adminService.users(usersQuery.parse(req.query)));
});

adminRouter.get('/users/:id', async (req, res) => {
  ok(res, await adminService.userDetail(param(req)));
});

adminRouter.patch('/users/:id/status', auditAs('user.locked', 'USER'), async (req, res) => {
  const input = updateStatusSchema.parse(req.body);
  req.audit!.action = STATUS_ACTION[input.status];
  const user = await adminService.setStatus(currentUserId(req), param(req), input);
  await auditSuccess(req, { meta: 'reason' in input ? { reason: input.reason } : {} });
  ok(res, user);
});

adminRouter.patch('/users/:id/role', auditAs('user.role_changed', 'USER'), async (req, res) => {
  const { systemRole } = updateRoleSchema.parse(req.body);
  const user = await adminService.setRole(currentUserId(req), param(req), systemRole);
  await auditSuccess(req);
  ok(res, user);
});

adminRouter.post('/users/:id/reset-password', auditAs('user.reset_sent', 'USER'), async (req, res) => {
  await adminService.sendPasswordReset(param(req));
  await auditSuccess(req);
  noContent(res);
});

adminRouter.get('/support/stats', async (_req, res) => {
  ok(res, await supportService.stats());
});

adminRouter.get('/support/tickets', async (req, res) => {
  ok(res, await supportService.listAll(ticketsQuery.parse(req.query)));
});

adminRouter.patch('/support/tickets/:id', auditAs('support.updated', 'SUPPORT'), async (req, res) => {
  const ticket = await supportService.update(currentUserId(req), param(req), updateTicketSchema.parse(req.body));
  await auditSuccess(req);
  ok(res, ticket);
});

adminRouter.get('/workspaces', async (req, res) => {
  ok(res, await adminService.workspaces(pageQuery.parse(req.query)));
});

adminRouter.delete('/workspaces/:id', auditAs('workspace.deleted', 'WORKSPACE'), async (req, res) => {
  await adminService.deleteWorkspace(currentUserId(req), param(req));
  await auditSuccess(req);
  noContent(res);
});
