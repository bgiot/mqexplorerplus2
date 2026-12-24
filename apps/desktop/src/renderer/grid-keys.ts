/** Keys of the lists (UI-052). */
import { MAC } from './shortcuts.ts';

type Keys = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

export type GridAction = { type: 'move'; to: number; extend: boolean } | { type: 'toggle' } | { type: 'open' } | { type: 'selectAll' };

/** `current`: index of the current row, -1 without one. `page`: how many rows fit. */
export function gridAction(e: Keys, current: number, count: number, page: number, mac = MAC): GridAction | undefined {
  const [command, other] = mac ? [e.metaKey, e.ctrlKey] : [e.ctrlKey, e.metaKey];
  if (command && !other && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a') return { type: 'selectAll' };
  if (e.ctrlKey || e.metaKey || e.altKey || count === 0) return undefined;
  if (!e.shiftKey && current !== -1) {
    if (e.key === ' ') return { type: 'toggle' };
    if (e.key === 'Enter') return { type: 'open' };
  }
  const targets: Record<string, number> = {
    ArrowDown: current + 1,
    ArrowUp: current - 1,
    PageDown: current + page,
    PageUp: current - page,
    Home: 0,
    End: count - 1,
  };
  const to = targets[e.key];
  return to === undefined ? undefined : { type: 'move', to: Math.max(0, Math.min(count - 1, to)), extend: e.shiftKey };
}

/** Rows to select and to deselect when the end of a range that starts at `anchor` moves. */
export function extendRange(anchor: number, from: number, to: number): { select: number[]; deselect: number[] } {
  const range = (a: number, b: number) => Array.from({ length: Math.abs(a - b) + 1 }, (_, i) => Math.min(a, b) + i);
  const select = range(anchor, to);
  const kept = new Set(select);
  return { select, deselect: range(anchor, from).filter((i) => !kept.has(i)) };
}
