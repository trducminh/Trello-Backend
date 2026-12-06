import { describe, expect, it } from 'vitest';
import { positionAfter, positionBetweenIds } from '../src/lib/position.js';
import { AppError } from '../src/lib/http.js';

const items = (() => {
  const a = positionAfter(null);
  const b = positionAfter(a);
  const c = positionAfter(b);
  return [
    { id: 'a', position: a },
    { id: 'b', position: b },
    { id: 'c', position: c },
  ];
})();

describe('position helper', () => {
  it('appends strictly increasing keys', () => {
    expect(items[0].position < items[1].position).toBe(true);
    expect(items[1].position < items[2].position).toBe(true);
  });

  it('appends to end when no neighbours given', () => {
    expect(positionBetweenIds(items) > items[2].position).toBe(true);
  });

  it('places between prev and next', () => {
    const p = positionBetweenIds(items, 'a', 'b');
    expect(p > items[0].position && p < items[1].position).toBe(true);
  });

  it('infers next from prev and prev from next', () => {
    const afterA = positionBetweenIds(items, 'a', null);
    expect(afterA > items[0].position && afterA < items[1].position).toBe(true);
    const beforeA = positionBetweenIds(items, null, 'a');
    expect(beforeA < items[0].position).toBe(true);
    const afterC = positionBetweenIds(items, 'c');
    expect(afterC > items[2].position).toBe(true);
  });

  it('works with unsorted siblings', () => {
    const p = positionBetweenIds([items[2], items[0], items[1]], 'b', 'c');
    expect(p > items[1].position && p < items[2].position).toBe(true);
  });

  it('rejects neighbours outside the container', () => {
    expect(() => positionBetweenIds(items, 'zzz')).toThrow(AppError);
  });

  it('rejects inverted neighbours', () => {
    expect(() => positionBetweenIds(items, 'c', 'a')).toThrow(/before/);
  });

  it('handles empty container', () => {
    expect(typeof positionBetweenIds([])).toBe('string');
  });
});
