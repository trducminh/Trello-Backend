import { generateKeyBetween } from 'fractional-indexing';
import { AppError } from './http.js';

export interface Positioned {
  id: string;
  position: string;
}

export const positionAfter = (last: string | null | undefined) => generateKeyBetween(last ?? null, null);

/** Key after every given position. Compares in JS because DB collation may order keys differently. */
export const positionAfterAll = (items: { position: string }[]) =>
  positionAfter(items.reduce<string | null>((max, i) => (max === null || i.position > max ? i.position : max), null));

/**
 * Resolve the new position from neighbour ids inside `siblings` (sorted or not, excluding the moved item).
 * No neighbours -> append at the end.
 */
export function positionBetweenIds(
  siblings: Positioned[],
  prevId?: string | null,
  nextId?: string | null,
): string {
  const sorted = [...siblings].sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
  const find = (id: string) => {
    const idx = sorted.findIndex((s) => s.id === id);
    if (idx < 0) throw new AppError('VALIDATION_ERROR', 'prevId/nextId must belong to the target container');
    return idx;
  };

  if (!prevId && !nextId) return positionAfter(sorted.at(-1)?.position);

  let prev: string | null = null;
  let next: string | null = null;
  if (prevId) {
    const i = find(prevId);
    prev = sorted[i].position;
    if (!nextId) next = sorted[i + 1]?.position ?? null;
  }
  if (nextId) {
    const j = find(nextId);
    next = sorted[j].position;
    if (!prevId) prev = sorted[j - 1]?.position ?? null;
  }
  if (prev !== null && next !== null && prev >= next) {
    throw new AppError('VALIDATION_ERROR', 'prevId must be placed before nextId');
  }
  return generateKeyBetween(prev, next);
}
