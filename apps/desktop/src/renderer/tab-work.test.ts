import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LONG_WORK_MS, TabWork } from './tab-work.ts';

describe('TabWork (UI-036)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('leaves out quick work', () => {
    const work = new TabWork();
    const changed = vi.fn();
    work.subscribe(changed);
    work.report('a', 'tab', { done: 0, total: 10 });
    vi.advanceTimersByTime(LONG_WORK_MS - 1);
    work.report('a', 'tab', undefined);
    vi.advanceTimersByTime(LONG_WORK_MS);
    expect(changed).not.toHaveBeenCalled();
    expect(work.getState()).toEqual({ tabs: new Set(), progress: null });
  });

  it('shows long work until it ends, and tells only about changes', () => {
    const work = new TabWork();
    work.report('a', 'tab', { done: 0 });
    vi.advanceTimersByTime(LONG_WORK_MS);
    expect(work.getState()).toEqual({ tabs: new Set(['tab']), progress: 'unknown' });
    work.report('a', 'tab', { done: 500, total: 1000 }); // still the same work: no new wait
    expect(work.getState().progress).toBe(0.5);
    const changed = vi.fn();
    work.subscribe(changed);
    work.report('a', 'tab', { done: 501, total: 1000 });
    expect(changed).not.toHaveBeenCalled();
    work.report('a', 'tab', undefined);
    expect(work.getState()).toEqual({ tabs: new Set(), progress: null });
  });

  it('puts the work of all tabs together', () => {
    const work = new TabWork();
    work.report('a', 'one', { done: 1, total: 2 });
    work.report('b', 'two', { done: 0, total: 0 });
    work.report('c', 'two', { done: 7 }); // of unknown length: does not count
    vi.advanceTimersByTime(LONG_WORK_MS);
    expect(work.getState()).toEqual({ tabs: new Set(['one', 'two']), progress: 0.75 });
    work.report('b', 'two', undefined);
    expect(work.getState()).toEqual({ tabs: new Set(['one', 'two']), progress: 0.5 });
  });
});
