/** Keys that read a list again, as each system is used to (UI-024). The View menu shows them too. */
import type { ReadAgain } from '../shared/types.ts';

type Keys = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

export const MAC = navigator.platform.startsWith('Mac');

/** F5 or ⌘R refreshes; Ctrl+F5 or ⌥⌘R reloads. */
export function readAgainKey(e: Keys, mac = MAC): ReadAgain | undefined {
  if (e.shiftKey) return undefined;
  if (e.key === 'F5' && !e.metaKey && !e.altKey) {
    if (!e.ctrlKey) return 'refresh';
    return mac ? undefined : 'reload';
  }
  if (!mac || !e.metaKey || e.ctrlKey) return undefined;
  // With Option the key types another character (®), so look at the key itself.
  if (e.altKey) return e.code === 'KeyR' ? 'reload' : undefined;
  return e.key.toLowerCase() === 'r' ? 'refresh' : undefined;
}

/** For tooltips. */
export const REFRESH_KEYS = MAC ? 'F5 or ⌘R' : 'F5';
export const RELOAD_KEYS = MAC ? '⌥⌘R' : 'Ctrl+F5';
