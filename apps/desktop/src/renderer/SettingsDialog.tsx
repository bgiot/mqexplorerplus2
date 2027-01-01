import { useState } from 'react';
import { EBCDIC_CODE_PAGES, validateSettings } from '../shared/settings.ts';
import type { ClientChoice, MqError, Settings } from '../shared/types.ts';
import { wantsPrereleases } from '../shared/versions.ts';
import { ErrorText } from './common.tsx';
import { Dialog, Field, TextField, toNumber, useFormCheck } from './form.tsx';

const THEMES: { value: Settings['theme']; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/** Settings (spec 09 §1). Mounted only while open, so it always starts from the saved values. */
export function SettingsDialog({ settings, installed, onClose }: { settings: Settings; installed: string; onClose: () => void }) {
  const [draft, setDraft] = useState(settings);
  // Numbers are kept as typed; the draft holds their value.
  const [text, setText] = useState({
    autoRefreshInterval: String(settings.autoRefreshInterval),
    defaultPort: String(settings.defaultPort),
    maxRecentConnections: String(settings.maxRecentConnections),
    browseLimit: String(settings.browseLimit),
    putPriority: String(settings.putPriority),
    connectTimeout: String(settings.connectTimeout),
  });
  const [error, setError] = useState<MqError | undefined>();
  const [saving, setSaving] = useState(false);
  const errors = validateSettings(draft);
  const check = useFormCheck(Object.keys(errors).length === 0);

  const change = (patch: Partial<Settings>) => setDraft((d) => ({ ...d, ...patch }));
  const numberInput = (key: keyof typeof text) => ({
    value: text[key],
    inputMode: 'numeric' as const,
    onChange: (value: string) => {
      setText((t) => ({ ...t, [key]: value }));
      change({ [key]: toNumber(value) });
    },
  });

  async function save() {
    if (saving || !check.passes()) return;
    setSaving(true);
    const result = await window.mqx.saveSettings(draft);
    setSaving(false);
    if (result.ok) onClose();
    else setError(result.error);
  }

  async function chooseFolder() {
    const result = await window.mqx.chooseMqClientFolder();
    if (!result.ok) setError(result.error);
    else if (result.value !== null) change({ mqClient: { mode: 'custom', path: result.value } });
  }

  const setClientMode = (mode: ClientChoice['mode']) =>
    change({ mqClient: mode === 'custom' ? { mode, path: settings.mqClient.mode === 'custom' ? settings.mqClient.path : '' } : { mode } });

  return (
    <Dialog title="Settings" formRef={check.formRef} onClose={onClose} onSubmit={() => void save()}>
      <h3>Lists</h3>
      <TextField label="Auto refresh interval (seconds)" help="Time between two automatic refreshes of a list." error={errors.autoRefreshInterval} {...numberInput('autoRefreshInterval')} />
      <TextField
        label="Queue depth warning"
        help="Marks queues holding more messages than this: a number, or a percentage of the maximum depth. 0 turns it off."
        error={errors.depthWarningThreshold}
        value={draft.depthWarningThreshold}
        onChange={(v) => change({ depthWarningThreshold: v.trim() })}
      />

      <h3>Messages</h3>
      <TextField label="Browse limit" help="Messages read by one search of a queue." error={errors.browseLimit} {...numberInput('browseLimit')} />
      <TextField label="Put priority" help="Filled in for new messages: 0 to 9." error={errors.putPriority} {...numberInput('putPriority')} />
      <Field label="EBCDIC code page" help="For showing IDs and hex data as EBCDIC." error={errors.ebcdicCodePage}>
        {(id) => (
          <select id={id} value={draft.ebcdicCodePage} onChange={(e) => change({ ebcdicCodePage: e.target.value })}>
            {EBCDIC_CODE_PAGES.map((page) => (
              <option key={page}>{page}</option>
            ))}
          </select>
        )}
      </Field>

      <h3>Connections</h3>
      <TextField label="Default port" help="Filled in for new remote connections." error={errors.defaultPort} {...numberInput('defaultPort')} />
      <TextField
        label="Default channel"
        help="Filled in for new remote connections."
        error={errors.defaultChannel}
        value={draft.defaultChannel}
        onChange={(defaultChannel) => change({ defaultChannel })}
      />
      <TextField label="Connection timeout (seconds)" help="How long to wait for a queue manager to answer." error={errors.connectTimeout} {...numberInput('connectTimeout')} />
      <TextField label="Recent connections" help="Number of items kept in the recent connections list." error={errors.maxRecentConnections} {...numberInput('maxRecentConnections')} />
      <Field label="MQ client" help="Used for remote connections opened from now on." error={errors.mqClient}>
        {(id, describedBy) => (
          <>
            <select id={id} value={draft.mqClient.mode} onChange={(e) => setClientMode(e.target.value as ClientChoice['mode'])}>
              <option value="auto">Automatic (bundled if available)</option>
              <option value="installed">Installed on this computer</option>
              <option value="custom">Other folder</option>
            </select>
            {draft.mqClient.mode === 'custom' && (
              <span className="folder">
                <span className="path">{draft.mqClient.path || 'No folder chosen'}</span>
                <button type="button" data-invalid={errors.mqClient !== undefined} aria-describedby={describedBy} onClick={() => void chooseFolder()}>
                  Browse…
                </button>
              </span>
            )}
          </>
        )}
      </Field>

      <Field label="Commands" help="For users without access to the command server. Lists of names still need it. Applies to new connections.">
        {(id, describedBy) => (
          <label className="check">
            <input id={id} type="checkbox" aria-describedby={describedBy} checked={draft.avoidPcf} onChange={(e) => change({ avoidPcf: e.target.checked })} /> Avoid PCF commands for queues
          </label>
        )}
      </Field>

      <h3>Appearance</h3>
      <Field label="Theme">
        {(id) => (
          <select id={id} value={draft.theme} onChange={(e) => change({ theme: e.target.value as Settings['theme'] })}>
            {THEMES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        )}
      </Field>

      <h3>Updates</h3>
      <Field label="New versions" help="Once a day. The app reads a list on its website, and sends nothing about you or your queue managers.">
        {(id, describedBy) => (
          <label className="check">
            <input id={id} type="checkbox" aria-describedby={describedBy} checked={draft.checkForUpdates} onChange={(e) => change({ checkForUpdates: e.target.checked })} /> Look for new versions
          </label>
        )}
      </Field>
      <Field label="Pre-releases" help="Versions to try out before the final one, such as 1.1.0-rc.1.">
        {(id, describedBy) => (
          <label className="check">
            <input id={id} type="checkbox" aria-describedby={describedBy} checked={wantsPrereleases(draft, installed)} onChange={(e) => change({ prereleases: e.target.checked })} /> Also tell me about pre-releases
          </label>
        )}
      </Field>

      <ErrorText error={error} />
      <div className="dialog-buttons">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" disabled={saving}>
          Save
        </button>
      </div>
    </Dialog>
  );
}
