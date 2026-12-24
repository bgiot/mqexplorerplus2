import { describe, expect, it } from 'vitest';
import { dropIndex, moveTab } from './tab-order.ts';

describe('order of the tabs (UI-023)', () => {
  const tabs = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  it.each([
    ['d', 0, 'dabc'],
    ['a', 4, 'bcda'],
    ['a', 2, 'bacd'],
    ['c', 1, 'acbd'],
    ['b', 1, 'abcd'],
    ['b', 2, 'abcd'],
    ['closed', 0, 'abcd'],
  ])('moves %s to %i: %s', (id, to, order) => expect(moveTab(tabs, id, to).map((t) => t.id).join('')).toBe(order));

  it('drops before or after a tab, by the half the pointer is on', () => {
    const places = [
      { left: 100, width: 50 },
      { left: 150, width: 100 },
    ];
    expect([0, 124, 126, 199, 201, 900].map((x) => dropIndex(places, x))).toEqual([0, 0, 1, 1, 2, 2]);
    expect(dropIndex([], 10)).toBe(0);
  });
});
