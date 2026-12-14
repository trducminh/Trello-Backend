import { describe, expect, it } from 'vitest';
import { diffSnapshots, snapshotName } from '../src/lib/audit.js';
import { analyticsQuery, updateStatusSchema } from '../src/modules/admin/admin.schema.js';
import { aggregateWorkload, workloadLevel, workloadThresholdsSchema, type WorkloadCard } from '../src/modules/stats/workload.service.js';
import { statusAfterReply } from '../src/modules/support/support.service.js';

describe('workload', () => {
  const t = { low: 5, high: 10 };
  const now = new Date('2026-12-14T00:00:00Z');
  const card = (c: Partial<WorkloadCard>): WorkloadCard => ({ dueDate: null, priority: 'MEDIUM', isDone: false, memberIds: ['a'], ...c });

  it('levels follow the thresholds', () => {
    expect([0, 1, 5, 6, 10, 11].map((n) => workloadLevel(n, t))).toEqual(['NONE', 'LOW', 'LOW', 'NORMAL', 'NORMAL', 'HIGH']);
  });

  it('counts shared cards for every member and keeps groups disjoint', () => {
    const past = new Date('2026-12-01T00:00:00Z');
    const { summary, members } = aggregateWorkload(
      [card({ memberIds: ['a', 'b'] }), card({ dueDate: past }), card({ dueDate: past, isDone: true }), card({ memberIds: [] })],
      ['a', 'b', 'c'],
      t,
      now,
    );
    expect(summary).toEqual({ assigned: 3, unassigned: 1, members: 3, overloaded: 0 });
    expect(members[0]).toMatchObject({ userId: 'a', total: 3, done: 1, inProgress: 1, overdue: 1, level: 'LOW' });
    expect(members[1]).toMatchObject({ userId: 'b', total: 1, inProgress: 1 });
    expect(members[2]).toMatchObject({ userId: 'c', total: 0, level: 'NONE' });
  });

  it('finished cards do not overload anyone', () => {
    const { summary } = aggregateWorkload(Array.from({ length: 20 }, () => card({ isDone: true })), ['a'], t, now);
    expect(summary.overloaded).toBe(0);
  });

  it('rejects thresholds out of order', () => {
    expect(workloadThresholdsSchema.safeParse({ low: 10, high: 10 }).success).toBe(false);
  });
});

describe('audit', () => {
  it('reports only changed fields, shortened', () => {
    expect(diffSnapshots({ name: 'a', description: null }, { name: 'a', description: 'x'.repeat(500) })).toEqual({
      description: { from: null, to: 'x'.repeat(120) },
    });
  });
  it('names entities', () => {
    expect(snapshotName({ title: 'Card' })).toBe('Card');
    expect(snapshotName(null)).toBeNull();
  });
});

describe('admin input', () => {
  it('needs a reason to lock but not to activate', () => {
    expect(updateStatusSchema.safeParse({ status: 'LOCKED' }).success).toBe(false);
    expect(updateStatusSchema.safeParse({ status: 'DISABLED', reason: '  ' }).success).toBe(false);
    expect(updateStatusSchema.safeParse({ status: 'ACTIVE' }).success).toBe(true);
  });
  it('validates analytics range and time zone', () => {
    const q = { from: '2026-12-01T00:00:00Z', to: '2026-12-08T00:00:00Z' };
    expect(analyticsQuery.safeParse({ ...q, tz: 'Asia/Saigon' }).success).toBe(true);
    expect(analyticsQuery.safeParse({ ...q, tz: "x'; --" }).success).toBe(false);
    expect(analyticsQuery.safeParse({ from: q.to, to: q.from }).success).toBe(false);
  });
});

describe('support status after a reply', () => {
  it('staff pick up pending tickets, requesters resume waiting or resolved ones', () => {
    expect(statusAfterReply('PENDING', true)).toBe('IN_PROGRESS');
    expect(statusAfterReply('WAITING', true)).toBe('WAITING');
    expect(statusAfterReply('PENDING', false)).toBe('PENDING');
    expect(statusAfterReply('WAITING', false)).toBe('IN_PROGRESS');
    expect(statusAfterReply('RESOLVED', false)).toBe('IN_PROGRESS');
  });
});
