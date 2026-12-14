import type { WorkspaceRole } from '@prisma/client';
import { toMemberUser, userSelect } from '../../lib/dto.js';
import { AppError, forbidden, notFound } from '../../lib/http.js';
import { prisma } from '../../lib/prisma.js';
import { emitBoardChanged, emitBoardDeleted, removeFromBoards, type BoardChange } from '../../lib/realtime.js';
import { canManageWorkspace } from '../../middlewares/access.js';

const boardBrief = { id: true, name: true, background: true, isArchived: true } as const;

async function getWorkspaceOrThrow(id: string) {
  const ws = await prisma.workspace.findUnique({ where: { id } });
  if (!ws) throw notFound('Workspace');
  return ws;
}

export async function workspaceBoardIds(workspaceId: string) {
  return (await prisma.board.findMany({ where: { workspaceId }, select: { id: true } })).map((b) => b.id);
}

/** Workspace membership decides board membership, so every board of the workspace changes with it. */
async function emitMemberChange(workspaceId: string, actorId: string, userId: string, action: BoardChange['action']) {
  const boardIds = await workspaceBoardIds(workspaceId);
  for (const boardId of boardIds) emitBoardChanged({ boardId, entity: 'member', action, entityId: userId, actorId });
  return boardIds;
}

const shape = (
  ws: { id: string; name: string; description: string | null; ownerId: string },
  role: WorkspaceRole,
) => ({ id: ws.id, name: ws.name, description: ws.description, ownerId: ws.ownerId, role });

export const workspacesService = {
  async list(userId: string) {
    const memberships = await prisma.workspaceMember.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      include: {
        workspace: {
          include: { boards: { where: { isArchived: false }, select: boardBrief, orderBy: { createdAt: 'asc' } } },
        },
      },
    });
    return memberships.map((m) => ({ ...shape(m.workspace, m.role), boards: m.workspace.boards }));
  },

  async create(userId: string, data: { name: string; description?: string | null }) {
    const ws = await prisma.workspace.create({
      data: {
        name: data.name,
        description: data.description ?? null,
        ownerId: userId,
        members: { create: { userId, role: 'OWNER' } },
      },
    });
    return { ...shape(ws, 'OWNER'), boards: [] };
  },

  async get(id: string, role: WorkspaceRole) {
    const ws = await getWorkspaceOrThrow(id);
    const members = await prisma.workspaceMember.findMany({
      where: { workspaceId: id },
      orderBy: { createdAt: 'asc' },
      include: { user: { select: userSelect } },
    });
    return { ...shape(ws, role), members: members.map((m) => toMemberUser(m.user, m.role)) };
  },

  async update(id: string, role: WorkspaceRole, data: { name?: string; description?: string | null }) {
    const ws = await prisma.workspace.update({ where: { id }, data });
    return shape(ws, role);
  },

  async remove(id: string, actorId: string) {
    const boardIds = await workspaceBoardIds(id);
    await prisma.workspace.delete({ where: { id } });
    for (const boardId of boardIds) emitBoardDeleted(boardId, actorId);
  },

  async addMember(workspaceId: string, actorId: string, data: { email: string; role: 'ADMIN' | 'MEMBER' }) {
    const user = await prisma.user.findUnique({ where: { email: data.email }, select: userSelect });
    if (!user) throw notFound('No account with this email');
    const existing = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: user.id } },
    });
    if (existing) throw new AppError('CONFLICT', 'User is already a member of this workspace');
    const m = await prisma.workspaceMember.create({ data: { workspaceId, userId: user.id, role: data.role } });
    await emitMemberChange(workspaceId, actorId, user.id, 'created');
    return toMemberUser(user, m.role);
  },

  async updateMember(workspaceId: string, actorId: string, userId: string, role: 'ADMIN' | 'MEMBER') {
    const m = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      include: { user: { select: userSelect } },
    });
    if (!m) throw notFound('Member');
    if (m.role === 'OWNER') throw forbidden('The owner role cannot be changed');
    const updated = await prisma.workspaceMember.update({ where: { id: m.id }, data: { role } });
    await emitMemberChange(workspaceId, actorId, userId, 'updated');
    return { ...toMemberUser(m.user, updated.role), previousRole: m.role };
  },

  async removeMember(workspaceId: string, actor: { userId: string; role: WorkspaceRole }, targetParam: string) {
    const targetId = targetParam === 'me' ? actor.userId : targetParam;
    const self = targetId === actor.userId;
    if (!self && !canManageWorkspace(actor.role)) throw forbidden('Workspace admin role required');
    const m = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: targetId } },
      include: { user: { select: { email: true } } },
    });
    if (!m) throw notFound('Member');
    if (m.role === 'OWNER') throw forbidden(self ? 'The owner cannot leave the workspace' : 'The owner cannot be removed');
    await prisma.$transaction([
      prisma.cardMember.deleteMany({ where: { userId: targetId, card: { list: { board: { workspaceId } } } } }),
      prisma.boardMember.deleteMany({ where: { userId: targetId, board: { workspaceId } } }),
      prisma.notification.deleteMany({ where: { userId: targetId, board: { workspaceId } } }),
      prisma.workspaceMember.delete({ where: { id: m.id } }),
    ]);
    // Emit first: the removed user's open board refetches and shows that access is gone.
    removeFromBoards(targetId, await emitMemberChange(workspaceId, actor.userId, targetId, 'deleted'));
    return { userId: targetId, email: m.user.email };
  },
};
