import { describe, expect, it } from 'vitest';
import { extendRange, gridAction } from './grid-keys.ts';

const press = (key: string, held: { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean } = {}) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...held,
});

describe('keys of the lists (UI-052)', () => {
  it.each([
    ['ArrowDown', 5, 6],
    ['ArrowDown', 99, 99],
    ['ArrowDown', -1, 0],
    ['ArrowUp', 5, 4],
    ['ArrowUp', -1, 0],
    ['PageDown', 5, 15],
    ['PageDown', 95, 99],
    ['PageUp', 15, 5],
    ['PageUp', 5, 0],
    ['Home', 50, 0],
    ['End', -1, 99],
  ])('%s goes from %i to %i', (key, from, to) => {
    expect(gridAction(press(key), from, 100, 10, false)).toEqual({ type: 'move', to, extend: false });
    expect(gridAction(press(key, { shiftKey: true }), from, 100, 10, false)).toEqual({ type: 'move', to, extend: true });
    expect(gridAction(press(key, { altKey: true }), from, 100, 10, false)).toBeUndefined();
    expect(gridAction(press(key), -1, 0, 10, false)).toBeUndefined();
  });

  it('selects all with the key of the system', () => {
    expect(gridAction(press('a', { ctrlKey: true }), -1, 9, 5, false)).toEqual({ type: 'selectAll' });
    expect(gridAction(press('a', { metaKey: true }), -1, 9, 5, true)).toEqual({ type: 'selectAll' });
    expect(gridAction(press('a', { ctrlKey: true }), -1, 9, 5, true)).toBeUndefined();
    expect(gridAction(press('a'), -1, 9, 5, false)).toBeUndefined();
  });

  it('toggles and opens the current row, if there is one', () => {
    expect(gridAction(press(' '), 0, 9, 5, false)).toEqual({ type: 'toggle' });
    expect(gridAction(press('Enter'), 0, 9, 5, false)).toEqual({ type: 'open' });
    expect(gridAction(press(' '), -1, 9, 5, false)).toBeUndefined();
    expect(gridAction(press('Enter'), -1, 9, 5, false)).toBeUndefined();
  });

  it('grows, shrinks and turns a range', () => {
    expect(extendRange(3, 3, 4)).toEqual({ select: [3, 4], deselect: [] });
    expect(extendRange(3, 6, 4)).toEqual({ select: [3, 4], deselect: [5, 6] });
    expect(extendRange(3, 5, 2)).toEqual({ select: [2, 3], deselect: [4, 5] });
  });
});
