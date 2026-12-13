import { Router } from 'express';
import { noContent, ok } from '../../lib/http.js';
import { loadWorkspaceAccess, workspaceAccessOf, param } from '../../middlewares/access.js';
import { currentUserId } from '../../middlewares/auth.js';
import { workspaceStats } from '../stats/stats.service.js';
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

workspacesRouter.post('/', async (req, res) => {
  ok(res, await workspacesService.create(currentUserId(req), createWorkspaceSchema.parse(req.body)), 201);
});

workspacesRouter.get('/:id', loadWorkspaceAccess(), async (req, res) => {
  const { workspaceId, role } = workspaceAccessOf(req);
  ok(res, await workspacesService.get(workspaceId, role));
});

workspacesRouter.patch('/:id', loadWorkspaceAccess({ manage: true }), async (req, res) => {
  const { workspaceId, role } = workspaceAccessOf(req);
  ok(res, await workspacesService.update(workspaceId, role, updateWorkspaceSchema.parse(req.body)));
});

workspacesRouter.delete('/:id', loadWorkspaceAccess({ owner: true }), async (req, res) => {
  await workspacesService.remove(workspaceAccessOf(req).workspaceId, currentUserId(req));
  noContent(res);
});

workspacesRouter.post('/:id/members', loadWorkspaceAccess({ manage: true }), async (req, res) => {
  ok(res, await workspacesService.addMember(workspaceAccessOf(req).workspaceId, currentUserId(req), addMemberSchema.parse(req.body)), 201);
});

workspacesRouter.patch('/:id/members/:userId', loadWorkspaceAccess({ manage: true }), async (req, res) => {
  const { role } = updateMemberSchema.parse(req.body);
  ok(res, await workspacesService.updateMember(workspaceAccessOf(req).workspaceId, currentUserId(req), param(req, 'userId'), role));
});

workspacesRouter.delete('/:id/members/:userId', loadWorkspaceAccess(), async (req, res) => {
  const { workspaceId, role } = workspaceAccessOf(req);
  await workspacesService.removeMember(workspaceId, { userId: currentUserId(req), role }, param(req, 'userId'));
  noContent(res);
});

workspacesRouter.get('/:id/stats', loadWorkspaceAccess(), async (req, res) => {
  ok(res, await workspaceStats(workspaceAccessOf(req).workspaceId));
});
