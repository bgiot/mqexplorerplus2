/** Which tabs have been working for a while, for the spinner in the tab and the bar on the icon of the app (UI-036). */
import { useContext, useEffect, useId, useSyncExternalStore } from 'react';
import type { AppProgress } from '../shared/types.ts';
import { TabId } from './running-jobs.ts';

/** Quick work does not show outside its own document. */
export const LONG_WORK_MS = 1000;

export interface Work {
  done: number;
  /** Undefined when it is not known how much there is to do. */
  total?: number | undefined;
}

export interface LongWork {
  tabs: ReadonlySet<string>;
  /** Of all long work together, in whole percents. */
  progress: AppProgress;
}

const NOTHING: LongWork = { tabs: new Set(), progress: null };

function together(items: readonly { tab: string; work: Work }[]): LongWork {
  if (items.length === 0) return NOTHING;
  const parts = items.flatMap(({ work: { done, total } }) => (total === undefined ? [] : [total > 0 ? Math.min(done / total, 1) : 1]));
  const share = parts.reduce((sum, p) => sum + p, 0) / parts.length;
  return { tabs: new Set(items.map((i) => i.tab)), progress: parts.length === 0 ? 'unknown' : Math.floor(share * 100) / 100 };
}

const same = (a: LongWork, b: LongWork) => a.progress === b.progress && a.tabs.size === b.tabs.size && [...a.tabs].every((t) => b.tabs.has(t));

export class TabWork {
  private readonly items = new Map<string, { tab: string; work: Work; long: boolean; timer: ReturnType<typeof setTimeout> }>();
  private readonly listeners = new Set<() => void>();
  private state = NOTHING;

  /** `source` tells the kinds of work of one tab apart. Without `work`, it has ended. */
  report(source: string, tab: string, work: Work | undefined): void {
    const item = this.items.get(source);
    if (!work) {
      if (!item) return;
      clearTimeout(item.timer);
      this.items.delete(source);
    } else if (item) {
      item.work = work;
    } else {
      const timer = setTimeout(() => {
        const started = this.items.get(source);
        if (started) started.long = true;
        this.update();
      }, LONG_WORK_MS);
      this.items.set(source, { tab, work, long: false, timer });
    }
    this.update();
  }

  readonly getState = (): LongWork => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private update(): void {
    const next = together([...this.items.values()].filter((i) => i.long));
    if (same(this.state, next)) return;
    this.state = next;
    for (const listener of this.listeners) listener();
  }
}

const tabWork = new TabWork();

/** Tells that the tab this component is in is working. */
export function useReportWork(work: Work | undefined): void {
  const tab = useContext(TabId);
  const source = useId();
  const working = work !== undefined;
  const { done = 0, total } = work ?? {};
  useEffect(() => tabWork.report(source, tab, working ? { done, total } : undefined), [source, tab, working, done, total]);
  useEffect(() => () => tabWork.report(source, tab, undefined), [source, tab]);
}

export const useLongWork = (): LongWork => useSyncExternalStore(tabWork.subscribe, tabWork.getState);
