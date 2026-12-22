import { useState } from 'react';
import type { Settings, ThemeSetting } from '../shared/types.ts';

export const THEMES: { value: ThemeSetting; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/** Quick theme choice in the top bar (SET-002). Main applies it; the new settings come back as an event. */
export function ThemeSelect({ settings }: { settings: Settings }) {
  const [failed, setFailed] = useState(false);
  return (
    <label className="theme-select">
      Theme
      <select
        value={settings.theme}
        onChange={(e) => {
          const theme = e.target.value as ThemeSetting;
          void window.mqx.saveSettings({ ...settings, theme }).then((r) => setFailed(!r.ok));
        }}
      >
        {THEMES.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {failed && <span className="error">Failed to save settings.</span>}
    </label>
  );
}
