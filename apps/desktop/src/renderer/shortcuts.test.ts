import { describe, expect, it } from 'vitest';
import { readAgainKey } from './shortcuts.ts';

const press = (key: string, held: { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean } = {}, code = key) => ({
  key,
  code,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...held,
});

describe('readAgainKey (UI-024)', () => {
  it('refreshes with F5 everywhere, and with Cmd+R on macOS only', () => {
    expect(readAgainKey(press('F5'), false)).toBe('refresh');
    expect(readAgainKey(press('F5'), true)).toBe('refresh');
    expect(readAgainKey(press('r', { metaKey: true }, 'KeyR'), true)).toBe('refresh');
    expect(readAgainKey(press('r', { metaKey: true }, 'KeyR'), false)).toBeUndefined();
  });

  it('reloads with Ctrl+F5, or Option+Cmd+R on macOS', () => {
    expect(readAgainKey(press('F5', { ctrlKey: true }), false)).toBe('reload');
    expect(readAgainKey(press('F5', { ctrlKey: true }), true)).toBeUndefined();
    expect(readAgainKey(press('®', { metaKey: true, altKey: true }, 'KeyR'), true)).toBe('reload');
  });

  it('leaves other keys alone: typing, Cmd+Shift+R (Open Remote Queue) and Cmd+F5 (VoiceOver)', () => {
    expect(readAgainKey(press('r', {}, 'KeyR'), true)).toBeUndefined();
    expect(readAgainKey(press('R', { metaKey: true, shiftKey: true }, 'KeyR'), true)).toBeUndefined();
    expect(readAgainKey(press('F5', { metaKey: true }), true)).toBeUndefined();
    expect(readAgainKey(press('r', { ctrlKey: true }, 'KeyR'), false)).toBeUndefined();
  });
});
