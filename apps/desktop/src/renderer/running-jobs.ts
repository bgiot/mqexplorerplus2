/** Which tabs have an action running, so that closing one can ask first (CON-061). */
import { createContext } from 'react';

/** Id of the tab a component is in. */
export const TabId = createContext('');

const running = new Map<string, number>();

/** Returns the function that ends it. A tab can have more than one job. */
export function jobStarted(tab: string): () => void {
  running.set(tab, (running.get(tab) ?? 0) + 1);
  return () => {
    const left = (running.get(tab) ?? 1) - 1;
    if (left > 0) running.set(tab, left);
    else running.delete(tab);
  };
}

export const hasRunningJob = (tab: string): boolean => running.has(tab);
