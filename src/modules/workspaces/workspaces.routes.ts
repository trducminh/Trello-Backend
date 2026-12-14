import { Router } from 'express';
import { noContent, ok } from '../../lib/http.js';
import { loadWorkspaceAccess, workspaceAccessOf, param } from '../../middlewares/access.js';
import { auditAs, auditSuccess } from '../../middlewares/audit.js';
import { currentUserId } from '../../middlewares/auth.js';
import { workspaceStats } from '../stats/stats.service.js';
import { workloadCardsQuery, workloadService, workloadThresholdsSchema } from '../stats/workload.service.js';
import {
  addMemberSchema,
  createWorkspaceSchema,
  updateMemberSchema,
  updateWorkspaceSchema,
} from './workspaces.schema.js';
import { workspacesService } from './workspaces.service.js';

// Mounted behind requireAuth in app.ts.
export const workspacesRouter = Router();

workspacesRouter.get('/', async (req, res) => {
  ok(res, await workspacesService.list(currentUserId(req)));
});

workspacesRouter.post('/', auditAs('workspace.created', 'WORKSPACE', { target: false }), async (req, res) => {
  const ws = await workspacesService.create(currentUserId(req), createWorkspaceSchema.parse(req.body));
  await auditSuccess(req, { entityId: ws.id });
  ok(res, ws, 201);
});

workspacesRouter.get('/:id', loadWorkspaceAccess(), async (req, res) => {
  const { workspaceId, role } = workspaceAccessOf(req);
  ok(res, await workspacesService.get(workspaceId, role));
});

workspacesRouter.patch('/:id', auditAs('workspace.updated', 'WORKSPACE'), loadWorkspaceAccess({ manage: true }), async (req, res) => {
  const { workspaceId, role } = workspaceAccessOf(req);
  const ws = await workspacesService.update(workspaceId, role, updateWorkspaceSchema.parse(req.body));
  await auditSuccess(req);
  ok(res, ws);
});

workspacesRouter.delete('/:id', auditAs('workspace.deleted', 'WORKSPACE'), loadWorkspaceAccess({ owner: true }), async (req, res) => {
  await workspacesService.remove(workspaceAccessOf(req).workspaceId, currentUserId(req));
  await auditSuccess(req);
  noContent(res);
});

workspacesRouter.post('/:id/members', auditAs('workspace.member_added', 'WORKSPACE'), loadWorkspaceAccess({ manage: true }), async (req, res) => {
  const member = await workspacesService.addMember(workspaceAccessOf(req).workspaceId, currentUserId(req), addMemberSchema.parse(req.body));
  await auditSuccess(req, { meta: { userId: member.userId, member: member.email, role: member.role } });
  ok(res, member, 201);
});

workspacesRouter.patch('/:id/members/:userId', auditAs('workspace.member_role_changed', 'WORKSPACE'), loadWorkspaceAccess({ manage: true }), async (req, res) => {
  const { role } = updateMemberSchema.parse(req.body);
  const { previousRole, ...member } = await workspacesService.updateMember(
    workspaceAccessOf(req).workspaceId,
    currentUserId(req),
    param(req, 'userId'),
    role,
  );
  await auditSuccess(req, { meta: { userId: member.userId, member: member.email, changes: { role: { from: previousRole, to: member.role } } } });
  ok(res, member);
});

workspacesRouter.delete('/:id/members/:userId', auditAs('workspace.member_removed', 'WORKSPACE'), loadWorkspaceAccess(), async (req, res) => {
  const { workspaceId, role } = workspaceAccessOf(req);
  const removed = await workspacesService.removeMember(workspaceId, { userId: currentUserId(req), role }, param(req, 'userId'));
  await auditSuccess(req, { meta: { userId: removed.userId, member: removed.email } });
  noContent(res);
});

workspacesRouter.get('/:id/stats', loadWorkspaceAccess(), async (req, res) => {
  ok(res, await workspaceStats(workspaceAccessOf(req).workspaceId));
});

workspacesRouter.get('/:id/workload', loadWorkspaceAccess(), async (req, res) => {
  ok(res, await workloadService.summary({ workspaceId: workspaceAccessOf(req).workspaceId }));
});

workspacesRouter.get('/:id/workload/cards', loadWorkspaceAccess(), async (req, res) => {
  const { memberId } = workloadCardsQuery.parse(req.query);
  ok(res, await workloadService.cards({ workspaceId: workspaceAccessOf(req).workspaceId }, memberId));
});

workspacesRouter.put('/:id/workload-thresholds', loadWorkspaceAccess({ manage: true }), async (req, res) => {
  ok(res, await workloadService.setThresholds(workspaceAccessOf(req).workspaceId, workloadThresholdsSchema.parse(req.body)));
});
