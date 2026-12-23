import { useEffect, useEffectEvent } from 'react';
import type { ReadAgain } from '../shared/types.ts';
import { isDialogOpen } from './form.tsx';
import { readAgainKey } from './shortcuts.ts';

/** Runs Refresh and Reload of the visible list, from the keyboard and from the View menu (UI-024). */
export function useReadAgain(visible: boolean, run: (what: ReadAgain) => void): void {
  const start = useEffectEvent((what: ReadAgain) => {
    if (!isDialogOpen()) run(what);
  });
  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      const what = readAgainKey(e);
      if (!what) return;
      e.preventDefault(); // also keeps the menu from doing it a second time
      start(what);
    };
    window.addEventListener('keydown', onKey);
    const stop = window.mqx.onMenuCommand((command) => {
      if (command.type === 'readAgain') start(command.what);
    });
    return () => {
      window.removeEventListener('keydown', onKey);
      stop();
    };
  }, [visible]);
}
