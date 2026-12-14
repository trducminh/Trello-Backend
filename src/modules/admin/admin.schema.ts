import { z } from 'zod';
import { AUDIT_ACTIONS } from '../../lib/audit.js';

export const pageQuery = z.object({
  q: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const isoDate = z.string().datetime().transform((v) => new Date(v));
const dateRange = { from: isoDate.optional(), to: isoDate.optional() };

export const usersQuery = pageQuery.extend({
  ...dateRange,
  status: z.enum(['ACTIVE', 'LOCKED', 'DISABLED']).optional(),
  role: z.enum(['USER', 'SUPER_ADMIN']).optional(),
});

const reason = z.string().trim().min(1, 'A reason is required').max(500);

export const updateStatusSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ACTIVE') }),
  z.object({ status: z.literal('LOCKED'), reason }),
  z.object({ status: z.literal('DISABLED'), reason }),
]);

export const updateRoleSchema = z.object({ systemRole: z.enum(['USER', 'SUPER_ADMIN']) });

export const auditQuery = pageQuery.extend({
  ...dateRange,
  action: z.enum(AUDIT_ACTIONS).optional(),
  entityType: z.enum(['USER', 'WORKSPACE', 'BOARD', 'CARD', 'SUPPORT']).optional(),
  entityId: z.string().uuid().optional(),
  result: z.enum(['SUCCESS', 'FAILURE']).optional(),
});

const MAX_RANGE_MS = 1100 * 24 * 3600 * 1000;

const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return /^[A-Za-z]/.test(tz);
  } catch {
    return false;
  }
};

export const analyticsQuery = z
  .object({
    from: isoDate,
    to: isoDate,
    bucket: z.enum(['day', 'week', 'month']).default('day'),
    tz: z.string().max(64).refine(isTimeZone, 'Unknown time zone').default('UTC'),
  })
  .refine((v) => v.from < v.to, 'from must be before to')
  .refine((v) => v.to.getTime() - v.from.getTime() <= MAX_RANGE_MS, 'The range is too long');

export type UsersQuery = z.infer<typeof usersQuery>;
export type UpdateStatus = z.infer<typeof updateStatusSchema>;
export type AuditQuery = z.infer<typeof auditQuery>;
export type AnalyticsQuery = z.infer<typeof analyticsQuery>;
