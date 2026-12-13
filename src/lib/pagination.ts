import { z } from 'zod';
import { AppError } from './http.js';

export const pageQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type PageQuery = z.infer<typeof pageQuery>;

interface Row {
  id: string;
  createdAt: Date;
}

export const encodeCursor = (r: Row) => Buffer.from(`${r.createdAt.toISOString()}|${r.id}`).toString('base64url');

const cursorSchema = z.tuple([z.string().datetime(), z.string().uuid()]);

/** Where-clause for rows older than the cursor in (createdAt desc, id desc) order. */
export function olderThan(cursor: string | undefined) {
  if (!cursor) return {};
  const parsed = cursorSchema.safeParse(Buffer.from(cursor, 'base64url').toString('utf8').split('|'));
  if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Invalid cursor');
  const [iso, id] = parsed.data;
  const createdAt = new Date(iso);
  return { OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: id } }] };
}

export const newestFirst = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];

/** Expects `limit + 1` rows so the presence of a next page is known without a count. */
export function toPage<R extends Row, T>(rows: R[], limit: number, map: (r: R) => T) {
  const items = rows.slice(0, limit);
  return { items: items.map(map), nextCursor: rows.length > limit ? encodeCursor(items[items.length - 1]) : null };
}
