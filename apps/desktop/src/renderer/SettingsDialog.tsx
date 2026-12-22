import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { validateSettings } from '../shared/settings.ts';
import type { ClientChoice, MqError, Settings } from '../shared/types.ts';
import { ErrorText } from './common.tsx';
import { THEMES } from './ThemeSelect.tsx';

/** Text of a number field while typing; an empty or odd text becomes NaN, which validation rejects. */
const toNumber = (text: string): number => (text.trim() === '' ? Number.NaN : Number(text));

/** Settings (spec 09 §1). Mounted only while open, so it always starts from the saved values. */
export function SettingsDialog({ settings, onClose }: { settings: Settings; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(settings);
  // Numbers are kept as typed; the draft holds their value.
  const [text, setText] = useState({
    autoRefreshInterval: String(settings.autoRefreshInterval),
    defaultPort: String(settings.defaultPort),
    maxRecentConnections: String(settings.maxRecentConnections),
  });
  const [error, setError] = useState<MqError | undefined>();
  const [saving, setSaving] = useState(false);
  const errors = validateSettings(draft);
  const valid = Object.keys(errors).length === 0;

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const change = (patch: Partial<Settings>) => setDraft((d) => ({ ...d, ...patch }));
  const numberInput = (key: keyof typeof text) => ({
    value: text[key],
    inputMode: 'numeric' as const,
    onChange: (value: string) => {
      setText((t) => ({ ...t, [key]: value }));
      change({ [key]: toNumber(value) });
    },
  });

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!valid || saving) return;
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
    <dialog ref={dialog} className="settings" aria-labelledby="settings-title" onClose={onClose}>
      <form onSubmit={(e) => void save(e)}>
        <h2 id="settings-title">Settings</h2>

        <h3>Lists</h3>
        <TextField label="Auto refresh interval (seconds)" help="Time between two automatic refreshes of a list." error={errors.autoRefreshInterval} {...numberInput('autoRefreshInterval')} />
        <TextField
          label="Queue depth warning"
          help="Marks queues holding more messages than this: a number, or a percentage of the maximum depth. 0 turns it off."
          error={errors.depthWarningThreshold}
          value={draft.depthWarningThreshold}
          onChange={(v) => change({ depthWarningThreshold: v.trim() })}
        />

        <h3>Connections</h3>
        <TextField label="Default port" help="Filled in for new remote connections." error={errors.defaultPort} {...numberInput('defaultPort')} />
        <TextField
          label="Default channel"
          help="Filled in for new remote connections."
          error={errors.defaultChannel}
          value={draft.defaultChannel}
          onChange={(defaultChannel) => change({ defaultChannel })}
        />
        <TextField label="Recent connections" help="Number of items kept in the recent connections list." error={errors.maxRecentConnections} {...numberInput('maxRecentConnections')} />
        <Field label="MQ client" help="Used for remote connections opened from now on." error={errors.mqClient}>
          {(id) => (
            <>
              <select id={id} value={draft.mqClient.mode} onChange={(e) => setClientMode(e.target.value as ClientChoice['mode'])}>
                <option value="auto">Automatic (bundled if available)</option>
                <option value="installed">Installed on this computer</option>
                <option value="custom">Other folder</option>
              </select>
              {draft.mqClient.mode === 'custom' && (
                <span className="folder">
                  <span className="path">{draft.mqClient.path || 'No folder chosen'}</span>
                  <button type="button" onClick={() => void chooseFolder()}>
                    Browse…
                  </button>
                </span>
              )}
            </>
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

        <ErrorText error={error} />
        <div className="dialog-buttons">
          <button type="button" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" disabled={!valid || saving}>
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}

function Field(props: { label: string; help?: string; error?: string | undefined; children: (id: string, describedBy: string) => ReactNode }) {
  const id = useId();
  const describedBy = `${id}-help`;
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      {props.children(id, describedBy)}
      <span id={describedBy} className={props.error ? 'error' : 'muted'}>
        {props.error ?? props.help}
      </span>
    </div>
  );
}

function TextField(props: {
  label: string;
  help: string;
  error: string | undefined;
  value: string;
  inputMode?: 'numeric';
  onChange: (value: string) => void;
}) {
  return (
    <Field label={props.label} help={props.help} error={props.error}>
      {(id, describedBy) => (
        <input
          id={id}
          value={props.value}
          inputMode={props.inputMode}
          aria-invalid={props.error !== undefined}
          aria-describedby={describedBy}
          onChange={(e) => props.onChange(e.target.value)}
        />
      )}
    </Field>
  );
}
