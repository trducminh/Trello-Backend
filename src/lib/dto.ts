import type { Prisma, User } from '@prisma/client';

type UserLike = Pick<User, 'id' | 'fullName' | 'email' | 'avatarKey' | 'systemRole' | 'updatedAt'>;

export const userSelect = {
  id: true,
  fullName: true,
  email: true,
  avatarKey: true,
  systemRole: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

export const avatarUrl = (u: Pick<User, 'id' | 'avatarKey' | 'updatedAt'>) =>
  u.avatarKey ? `/api/users/${u.id}/avatar?v=${u.updatedAt.getTime()}` : null;

export const toUser = (u: UserLike) => ({
  id: u.id,
  fullName: u.fullName,
  email: u.email,
  avatarUrl: avatarUrl(u),
  systemRole: u.systemRole,
});

export const toMemberUser = (u: UserLike, role: string) => ({
  userId: u.id,
  fullName: u.fullName,
  email: u.email,
  avatarUrl: avatarUrl(u),
  role,
});

export const cardSummaryInclude = {
  labels: { select: { labelId: true } },
  members: { select: { userId: true } },
  checklists: { select: { items: { select: { isCompleted: true } } } },
  _count: { select: { comments: true, attachments: true } },
} satisfies Prisma.CardInclude;

export type CardWithSummary = Prisma.CardGetPayload<{ include: typeof cardSummaryInclude }>;

export function toCardSummary(c: CardWithSummary) {
  const items = c.checklists.flatMap((cl) => cl.items);
  return {
    id: c.id,
    listId: c.listId,
    title: c.title,
    position: c.position,
    dueDate: c.dueDate ? c.dueDate.toISOString() : null,
    priority: c.priority,
    labelIds: c.labels.map((l) => l.labelId),
    memberIds: c.members.map((m) => m.userId),
    checklist: { done: items.filter((i) => i.isCompleted).length, total: items.length },
    commentCount: c._count.comments,
    attachmentCount: c._count.attachments,
    hasDescription: !!c.description && c.description.trim().length > 0,
  };
}

export const toLabel = (l: { id: string; boardId: string; name: string; color: string }) => ({
  id: l.id,
  boardId: l.boardId,
  name: l.name,
  color: l.color,
});

export const toList = (l: { id: string; boardId: string; name: string; position: string; isDone: boolean }) => ({
  id: l.id,
  boardId: l.boardId,
  name: l.name,
  position: l.position,
  isDone: l.isDone,
});
