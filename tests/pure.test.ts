import { describe, expect, it } from 'vitest';
import { canManageWorkspace, effectiveBoardRole, isUuid } from '../src/middlewares/access.js';
import { avatarUrl, toCardSummary } from '../src/lib/dto.js';
import { registerSchema, resetSchema } from '../src/modules/auth/auth.schema.js';
import { searchQuery } from '../src/modules/boards/boards.schema.js';
import { updateCardSchema, moveCardSchema } from '../src/modules/cards/cards.schema.js';
import { createLabelSchema } from '../src/modules/labels/labels.schema.js';
import { buildSearchWhere } from '../src/modules/boards/boards.service.js';
import { buildStats } from '../src/modules/stats/stats.service.js';
import { decodeFileName } from '../src/modules/attachments/attachments.service.js';
import { safeFileName } from '../src/lib/minio.js';

describe('permission helpers', () => {
  it('resolves effective board role', () => {
    expect(effectiveBoardRole(null, 'ADMIN')).toBeNull();
    expect(effectiveBoardRole(undefined, undefined)).toBeNull();
    expect(effectiveBoardRole('OWNER', null)).toBe('ADMIN');
    expect(effectiveBoardRole('ADMIN', 'MEMBER')).toBe('ADMIN');
    expect(effectiveBoardRole('MEMBER', 'ADMIN')).toBe('ADMIN');
    expect(effectiveBoardRole('MEMBER', 'MEMBER')).toBe('MEMBER');
    expect(effectiveBoardRole('MEMBER', null)).toBe('MEMBER');
  });

  it('workspace management roles', () => {
    expect(canManageWorkspace('OWNER')).toBe(true);
    expect(canManageWorkspace('ADMIN')).toBe(true);
    expect(canManageWorkspace('MEMBER')).toBe(false);
    expect(canManageWorkspace(null)).toBe(false);
  });

  it('uuid check', () => {
    expect(isUuid('11111111-1111-4111-8111-111111111111')).toBe(true);
    expect(isUuid('me')).toBe(false);
    expect(isUuid(undefined)).toBe(false);
  });
});

describe('zod schemas', () => {
  it('register normalises email and enforces password length', () => {
    const ok = registerSchema.parse({ fullName: ' An ', email: ' A@B.COM ', password: '12345678' });
    expect(ok).toEqual({ fullName: 'An', email: 'a@b.com', password: '12345678' });
    expect(registerSchema.safeParse({ fullName: 'x', email: 'a@b.com', password: 'short' }).success).toBe(false);
    expect(resetSchema.safeParse({ token: 't', newPassword: '1234567' }).success).toBe(false);
  });

  it('card update accepts null dueDate and rejects empty body / bad priority', () => {
    expect(updateCardSchema.parse({ dueDate: null })).toEqual({ dueDate: null });
    expect(updateCardSchema.safeParse({ dueDate: '2026-01-01T00:00:00.000Z' }).success).toBe(true);
    expect(updateCardSchema.safeParse({}).success).toBe(false);
    expect(updateCardSchema.safeParse({ priority: 'CRITICAL' }).success).toBe(false);
  });

  it('move requires toListId uuid', () => {
    expect(moveCardSchema.safeParse({ prevId: null }).success).toBe(false);
    expect(moveCardSchema.safeParse({ toListId: '11111111-1111-4111-8111-111111111111', prevId: null }).success).toBe(true);
  });

  it('label color must be hex', () => {
    expect(createLabelSchema.safeParse({ name: 'Bug', color: '#FF00aa' }).success).toBe(true);
    expect(createLabelSchema.safeParse({ name: 'Bug', color: 'red' }).success).toBe(false);
  });

  it('search drops empty params', () => {
    expect(searchQuery.parse({ q: '', priority: '', due: 'today' })).toEqual({ due: 'today' });
    expect(searchQuery.safeParse({ due: 'yesterday' }).success).toBe(false);
  });
});

describe('search where builder', () => {
  const boardId = 'b';
  const now = new Date('2026-06-15T10:00:00.000Z');

  it('combines filters with AND', () => {
    const w = buildSearchWhere(boardId, { q: 'Fix', memberId: 'u', labelId: 'l', listId: 'L', priority: 'HIGH' }, now);
    expect(w.title).toEqual({ contains: 'Fix', mode: 'insensitive' });
    expect(w.members).toEqual({ some: { userId: 'u' } });
    expect(w.labels).toEqual({ some: { labelId: 'l' } });
    expect(w.listId).toBe('L');
    expect(w.priority).toBe('HIGH');
    expect(w.isArchived).toBe(false);
  });

  it('due filters', () => {
    expect(buildSearchWhere(boardId, { due: 'none' }, now).dueDate).toBeNull();
    const overdue = buildSearchWhere(boardId, { due: 'overdue' }, now);
    expect(overdue.dueDate).toEqual({ lt: now });
    expect(overdue.list).toMatchObject({ isDone: false });
    expect(buildSearchWhere(boardId, { due: 'today' }, now).dueDate).toEqual({
      gte: new Date('2026-06-15T00:00:00.000Z'),
      lt: new Date('2026-06-16T00:00:00.000Z'),
    });
  });
});

describe('stats aggregation', () => {
  it('computes totals, done and in-progress', () => {
    const s = buildStats(
      [
        { id: '1', name: 'To Do', isDone: false, count: 3 },
        { id: '2', name: 'Done', isDone: true, count: 2 },
      ],
      [
        { priority: 'HIGH', count: 4 },
        { priority: 'LOW', count: 1 },
      ],
      1,
    );
    expect(s).toEqual({
      total: 5,
      done: 2,
      inProgress: 3,
      overdue: 1,
      byList: [
        { listId: '1', name: 'To Do', count: 3 },
        { listId: '2', name: 'Done', count: 2 },
      ],
      byPriority: { LOW: 1, MEDIUM: 0, HIGH: 4, URGENT: 0 },
    });
  });
});

describe('dto + file helpers', () => {
  it('avatarUrl is versioned or null', () => {
    const updatedAt = new Date(1000);
    expect(avatarUrl({ id: 'u', avatarKey: null, updatedAt })).toBeNull();
    expect(avatarUrl({ id: 'u', avatarKey: 'k', updatedAt })).toBe('/api/users/u/avatar?v=1000');
  });

  it('card summary aggregates checklist and counts', () => {
    const s = toCardSummary({
      id: 'c',
      listId: 'l',
      title: 't',
      description: '  ',
      dueDate: null,
      position: 'a0',
      priority: 'MEDIUM',
      isArchived: false,
      createdById: 'u',
      createdAt: new Date(),
      updatedAt: new Date(),
      labels: [{ labelId: 'x' }],
      members: [{ userId: 'u' }],
      checklists: [{ items: [{ isCompleted: true }, { isCompleted: false }] }, { items: [{ isCompleted: true }] }],
      _count: { comments: 2, attachments: 1 },
    });
    expect(s.checklist).toEqual({ done: 2, total: 3 });
    expect(s.hasDescription).toBe(false);
    expect(s.labelIds).toEqual(['x']);
    expect(s.commentCount).toBe(2);
  });

  it('file names', () => {
    expect(decodeFileName(Buffer.from('báo cáo.pdf', 'utf8').toString('latin1'))).toBe('báo cáo.pdf');
    expect(decodeFileName('plain.txt')).toBe('plain.txt');
    expect(safeFileName('../../etc/pass wd')).not.toContain('/');
  });
});
