import { useEffect, useState } from 'react';
import type { ThemeSetting } from '../shared/types.ts';

const OPTIONS: { value: ThemeSetting; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/**
 * Theme choice (SET-002). Main applies it with nativeTheme, so the page's prefers-color-scheme styles,
 * native controls and the window frame all switch together; 'System' follows OS changes live.
 */
export function ThemeSelect() {
  const [theme, setTheme] = useState<ThemeSetting | undefined>();

  useEffect(() => {
    void window.mqx.getTheme().then(setTheme);
  }, []);

  if (!theme) return null;
  return (
    <label className="theme-select">
      Theme
      <select
        value={theme}
        onChange={(e) => {
          const next = e.target.value as ThemeSetting;
          setTheme(next);
          void window.mqx.setTheme(next);
        }}
      >
        {OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
