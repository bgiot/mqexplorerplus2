/** Chooses the columns of the message lists (MSG-011). */
import type { MqError } from '@mqx/mq-core';
import { useState } from 'react';
import { DEFAULT_SETTINGS } from '../shared/settings.ts';
import type { Settings } from '../shared/types.ts';
import { ErrorText } from './common.tsx';
import { Dialog } from './form.tsx';
import { Check } from './ObjectTab.tsx';

export function ColumnsDialog(props: { columns: readonly { key: string; label: string }[]; settings: Settings; onClose: () => void }) {
  const [shown, setShown] = useState<ReadonlySet<string>>(() => new Set(props.settings.messageColumns));
  const [error, setError] = useState<MqError | undefined>();

  function toggle(key: string, show: boolean) {
    const next = new Set(shown);
    if (show) next.add(key);
    else next.delete(key);
    setShown(next);
  }

  async function save() {
    const messageColumns = props.columns.map((c) => c.key).filter((key) => shown.has(key));
    const result = await window.mqx.saveSettings({ ...props.settings, messageColumns });
    if (result.ok) props.onClose();
    else setError(result.error);
  }

  return (
    <Dialog title="Columns" onClose={props.onClose} onSubmit={() => void save()}>
      <p className="muted">For all message lists.</p>
      <div className="column-choice">
        {props.columns.map(({ key, label }) => (
          <Check key={key} label={label} checked={shown.has(key)} onChange={(show) => toggle(key, show)} />
        ))}
      </div>
      <ErrorText error={error} />
      <div className="dialog-buttons">
        <button type="button" className="to-default" onClick={() => setShown(new Set(DEFAULT_SETTINGS.messageColumns))}>
          Default
        </button>
        <button type="button" onClick={props.onClose}>
          Cancel
        </button>
        <button type="submit">OK</button>
      </div>
    </Dialog>
  );
}
