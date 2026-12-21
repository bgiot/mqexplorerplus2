/**
 * UI preferences kept until the settings store of spec 09 arrives (M1): for now only the theme (SET-002).
 * Stored as JSON in the per-user app data folder (ARC-043). Never holds secrets.
 */
import { app, nativeTheme } from 'electron';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ThemeSchema } from '../shared/schemas.ts';
import type { ThemeSetting } from '../shared/types.ts';

const file = (): string => join(app.getPath('userData'), 'preferences.json');

export function loadTheme(): ThemeSetting {
  try {
    const parsed = ThemeSchema.safeParse((JSON.parse(readFileSync(file(), 'utf8')) as { theme?: unknown }).theme);
    return parsed.success ? parsed.data : 'system';
  } catch {
    return 'system';
  }
}

/**
 * Applies the theme app-wide: `nativeTheme.themeSource` drives `prefers-color-scheme` in every page and the
 * native window frame and menus. 'system' tracks OS changes live.
 */
export function applyTheme(theme: ThemeSetting): void {
  nativeTheme.themeSource = theme;
}

export function saveTheme(theme: ThemeSetting): void {
  mkdirSync(app.getPath('userData'), { recursive: true });
  writeFileSync(file(), JSON.stringify({ theme }, null, 2));
}
