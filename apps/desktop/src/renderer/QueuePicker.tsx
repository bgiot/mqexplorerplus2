import { isSystemObjectName, type MqError } from '@mqx/mq-core';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ErrorText } from './common.tsx';
import { Dialog, Field, Lock, useFormCheck } from './form.tsx';
import { Check } from './ObjectTab.tsx';

/** A long suggestion list helps nobody and slows typing down. */
const MAX_SUGGESTIONS = 100;

/** Queue name with suggestions from the queue manager (CON-022). Any name can be typed. */
function QueueNameField(props: { connectionId: string; value: string; problem: string | undefined; onChange: (name: string) => void }) {
  const { connectionId, value } = props;
  const [names, setNames] = useState<readonly string[] | undefined>();
  const [error, setError] = useState<MqError | undefined>();
  const [includeSystem, setIncludeSystem] = useState(false);

  useEffect(() => {
    let current = true;
    void window.mqx.findQueues(connectionId).then((r) => {
      if (!current) return;
      if (r.ok) setNames(r.value);
      else setError(r.error);
    });
    return () => {
      current = false;
    };
  }, [connectionId]);

  const suggestions = useMemo(() => {
    const typed = value.toUpperCase();
    return (names ?? []).filter((n) => (includeSystem || !isSystemObjectName(n)) && n.toUpperCase().includes(typed)).slice(0, MAX_SUGGESTIONS);
  }, [names, includeSystem, value]);

  return (
    <>
      <Field label="Queue" error={props.problem} help={error ? 'The list of queues could not be read. You can still type a name.' : names ? 'Type a part of the name to see matching queues.' : 'Reading the queues…'}>
        {(id, describedBy) => (
          <>
            <input id={id} list={`${id}-list`} value={value} maxLength={48} autoFocus aria-invalid={props.problem !== undefined} aria-describedby={describedBy} onChange={(e) => props.onChange(e.target.value)} />
            <datalist id={`${id}-list`}>
              {suggestions.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </>
        )}
      </Field>
      <Check label="Include system queues" checked={includeSystem} onChange={setIncludeSystem} />
    </>
  );
}

/**
 * Asks for a queue: the one to open (CON-020) or where to forward messages to (CON-024). `onChoose` returns an
 * error to show, or nothing when it is done; it then closes the dialog itself.
 */
export function QueuePicker(props: {
  title: string;
  text?: string;
  /** Above the queue. */
  children?: ReactNode;
  submit: string;
  busyText: string;
  connectionId: string;
  /** Not allowed, for example the queue the messages come from. */
  exclude?: string;
  onChoose: (queue: string) => Promise<MqError | undefined>;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MqError | undefined>();
  const queue = name.trim();
  const same = queue !== '' && queue === props.exclude;
  const check = useFormCheck(queue !== '' && !same);
  const problem = same ? 'The messages are on this queue already' : queue === '' && check.showMissing ? 'Enter the name of a queue' : undefined;

  async function choose() {
    if (busy) return;
    setError(undefined);
    if (!check.passes()) return;
    setBusy(true);
    const failed = await props.onChoose(queue);
    setBusy(false);
    setError(failed);
  }

  return (
    <Dialog title={props.title} busy={busy} formRef={check.formRef} onClose={props.onClose} onSubmit={() => void choose()}>
      {props.text && <p>{props.text}</p>}
      <Lock on={busy}>
        {props.children}
        <QueueNameField connectionId={props.connectionId} value={name} problem={problem} onChange={setName} />
      </Lock>
      <ErrorText error={error} />
      <div className="dialog-buttons">
        <button type="button" disabled={busy} onClick={props.onClose}>
          Cancel
        </button>
        <button type="submit" disabled={busy}>
          {busy ? props.busyText : props.submit}
        </button>
      </div>
    </Dialog>
  );
}
