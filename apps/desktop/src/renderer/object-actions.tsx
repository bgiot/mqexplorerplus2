/** Actions on queues, channels and listeners, with their dialogs (spec 04 §2.3, §3.3, §4.2). */
import {
  canChangeChannel,
  canChangeListener,
  canChangeQueue,
  canEmptyQueue,
  isSystemObjectName,
  MAX_SEQUENCE_NUMBER,
  type ChannelChange,
  type ChannelRow,
  type ChannelStopMode,
  type ListenerRow,
  type QueueRow,
} from '@mqx/mq-core';
import { useState, type ReactNode } from 'react';
import type { Result } from '../shared/types.ts';
import { Dialog, Field, TextField, toNumber, useFormCheck } from './form.tsx';
import { Check } from './ObjectTab.tsx';
import type { JobControl, JobStep, ObjectJob } from './object-job.ts';
import type { RowAction } from './row-actions.ts';

/** Reads these rows again. */
export type Refresh = (names: string[]) => void;

/** A dialog asks first; `start` runs the action once the user agrees. */
interface Pending<R> {
  rows: R[];
  refresh: Refresh;
}

const names = (rows: readonly { name: string }[]): string[] => rows.map((r) => r.name);
const errorOf = async (call: Promise<Result<null>>) => {
  const result = await call;
  return result.ok ? undefined : result.error;
};

function Buttons({ submit, danger, disabled, cancel = 'Cancel', onClose }: { submit: string; danger?: boolean; disabled?: boolean; cancel?: string; onClose: () => void }) {
  return (
    <div className="dialog-buttons">
      {/* The button that changes nothing has the focus (UI-034). */}
      <button type="button" autoFocus={danger} onClick={onClose}>
        {cancel}
      </button>
      <button type="submit" className={danger ? 'danger' : undefined} disabled={disabled}>
        {submit}
      </button>
    </div>
  );
}

function Names({ rows }: { rows: readonly { name: string }[] }) {
  return (
    <ul className="names">
      {rows.map((r) => (
        <li key={r.name}>{r.name}</li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Queues

type EmptyMode = 'delete' | 'truncate';

function EmptyQueuesDialog({ rows, mode, onConfirm, onClose }: { rows: QueueRow[]; mode: EmptyMode; onConfirm: () => void; onClose: () => void }) {
  // EXP-027: the queue manager itself depends on these.
  const system = names(rows).filter(isSystemObjectName);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const confirmed = system.every((name) => typed[name]?.trim() === name);
  return (
    <Dialog title="Empty queues" onClose={onClose} onSubmit={() => confirmed && onConfirm()}>
      <p>You are going to empty the following queue(s) ({mode.toUpperCase()} command):</p>
      <ul className="names">
        {rows.map((q) => (
          <li key={q.name}>
            {q.name}
            {q.type === 'alias' && ` (alias: this deletes the messages of ${q.baseQueue ?? 'its target'})`}
          </li>
        ))}
      </ul>
      {system.length > 0 && <p className="error">IBM MQ uses the SYSTEM queues itself. Emptying one can break the queue manager.</p>}
      {system.map((name) => (
        <TextField key={name} label={`Type ${name}`} help="To confirm." value={typed[name] ?? ''} onChange={(v) => setTyped((old) => ({ ...old, [name]: v }))} />
      ))}
      <p>Are you sure?</p>
      <Buttons submit="Yes" cancel="No" danger disabled={!confirmed} onClose={onClose} />
    </Dialog>
  );
}

/** Get/put status and emptying, for the Queues tab and for the queue of a message list. */
export function useQueueActions(connectionId: string, job: ObjectJob): { actions: (refresh: Refresh) => RowAction<QueueRow>[]; dialog: ReactNode } {
  const [emptying, setEmptying] = useState<(Pending<QueueRow> & { mode: EmptyMode }) | undefined>();

  const inhibit = (type: 'get' | 'put', inhibited: boolean, refresh: Refresh): RowAction<QueueRow> => ({
    label: `${type === 'get' ? 'Get' : 'Put'}: ${inhibited ? 'inhibit' : 'allow'}`,
    icon: inhibited ? 'lock' : 'unlock',
    separated: type === 'get' && !inhibited,
    enabled: (rows) => rows.some((q) => canChangeQueue(q, type)),
    run: (rows) =>
      void job
        .run(`Changing '${type}' status…`, names(rows.filter((q) => canChangeQueue(q, type))), (name) => errorOf(window.mqx.changeQueue(connectionId, name, { type, inhibited })))
        .then(refresh),
  });

  const deleteAll: JobStep = async (name, control: JobControl) => {
    let deleted = 0;
    while (!control.stopped()) {
      const result = await window.mqx.emptyQueue(connectionId, name);
      if (!result.ok) return { ...result.error, details: { ...result.error.details, Deleted: String(deleted + Number(result.error.details['Deleted'] ?? 0)) } };
      deleted += result.value.deleted;
      control.report(`${deleted.toLocaleString()} messages deleted`);
      if (result.value.empty) break;
    }
    return undefined;
  };

  const empty = ({ rows, mode, refresh }: Pending<QueueRow> & { mode: EmptyMode }) => {
    setEmptying(undefined);
    const step: JobStep = mode === 'delete' ? deleteAll : (name) => errorOf(window.mqx.changeQueue(connectionId, name, { type: 'truncate' }));
    void job.run('Emptying queues…', names(rows), step).then((handled) => {
      // Emptying an alias changes the queue behind it.
      const targets = rows.filter((q) => q.type === 'alias' && q.baseQueue && handled.includes(q.name)).map((q) => q.baseQueue ?? '');
      refresh([...new Set([...handled, ...targets])]);
    });
  };

  return {
    actions: (refresh) => [
      inhibit('get', false, refresh),
      inhibit('get', true, refresh),
      inhibit('put', false, refresh),
      inhibit('put', true, refresh),
      {
        label: 'Clear (delete)…',
        icon: 'delete',
        title: 'Deletes the messages one by one. Works while other programs use the queue.',
        separated: true,
        enabled: (rows) => rows.every(canEmptyQueue),
        run: (rows) => setEmptying({ rows, mode: 'delete', refresh }),
      },
      {
        label: 'Clear (truncate)…',
        icon: 'delete',
        title: 'Removes all messages at once. Only for local queues that no program has open.',
        enabled: (rows) => rows.every((q) => canChangeQueue(q, 'truncate')),
        run: (rows) => setEmptying({ rows, mode: 'truncate', refresh }),
      },
    ],
    dialog: emptying && <EmptyQueuesDialog rows={emptying.rows} mode={emptying.mode} onConfirm={() => empty(emptying)} onClose={() => setEmptying(undefined)} />,
  };
}

// ---------------------------------------------------------------------------
// Channels

const STOP_MODES: [ChannelStopMode, string, string][] = [
  ['quiesce', 'Normal', 'Waits for the current batch of messages to finish.'],
  ['force', 'Force', 'Ends the current batch. Messages may stay in doubt.'],
  ['terminate', 'Terminate', 'Also ends the process or thread of the channel. Use it when force does not work.'],
];

interface ChannelDialogProps {
  rows: ChannelRow[];
  onConfirm: (change: ChannelChange) => void;
  onClose: () => void;
}

function StopChannelDialog({ rows, ownChannel, onConfirm, onClose }: ChannelDialogProps & { ownChannel: string | undefined }) {
  const [mode, setMode] = useState<ChannelStopMode>('quiesce');
  const [inactive, setInactive] = useState(false);
  return (
    <Dialog title="Stop channel" onClose={onClose} onSubmit={() => onConfirm({ type: 'stop', mode, inactive })}>
      <Names rows={rows} />
      {rows.some((r) => r.name === ownChannel) && (
        <p className="error">You are connected through {ownChannel}. Stopping it ends this connection, and you cannot start it again from here.</p>
      )}
      <Field label="Mode" help={STOP_MODES.find(([value]) => value === mode)?.[2] ?? ''}>
        {(id, describedBy) => (
          <select id={id} aria-describedby={describedBy} value={mode} onChange={(e) => setMode(e.target.value as ChannelStopMode)}>
            {STOP_MODES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Check label="Set inactive (it can start again by itself)" checked={inactive} onChange={setInactive} />
      <Buttons submit="OK" onClose={onClose} />
    </Dialog>
  );
}

function ResetChannelDialog({ rows, onConfirm, onClose }: ChannelDialogProps) {
  const [text, setText] = useState('1');
  const sequenceNumber = toNumber(text);
  const valid = Number.isInteger(sequenceNumber) && sequenceNumber >= 1 && sequenceNumber <= MAX_SEQUENCE_NUMBER;
  const check = useFormCheck(valid);
  return (
    <Dialog title="Reset channel" formRef={check.formRef} onClose={onClose} onSubmit={() => check.passes() && onConfirm({ type: 'reset', sequenceNumber })}>
      <Names rows={rows} />
      <TextField
        label="Message sequence number"
        help="Number of the next message. Both ends of the channel must agree on it."
        error={valid ? undefined : `Enter a number from 1 to ${MAX_SEQUENCE_NUMBER}`}
        inputMode="numeric"
        value={text}
        onChange={(v) => setText(v.trim())}
      />
      <Buttons submit="OK" onClose={onClose} />
    </Dialog>
  );
}

function ResolveChannelDialog({ rows, onConfirm, onClose }: ChannelDialogProps) {
  const [action, setAction] = useState<'commit' | 'backout'>('commit');
  return (
    <Dialog title="Resolve channel" onClose={onClose} onSubmit={() => onConfirm({ type: 'resolve', action })}>
      <Names rows={rows} />
      <p>Choose what to do with the messages in doubt. A wrong choice loses or duplicates messages, so check first whether the other end received them.</p>
      <div className="segmented" role="radiogroup" aria-label="Messages in doubt">
        <label>
          <input type="radio" checked={action === 'commit'} onChange={() => setAction('commit')} /> Commit (they arrived: remove them)
        </label>
        <label>
          <input type="radio" checked={action === 'backout'} onChange={() => setAction('backout')} /> Backout (send them again)
        </label>
      </div>
      <Buttons submit="OK" onClose={onClose} />
    </Dialog>
  );
}

const CHANNEL_TITLES = { start: 'Starting channels…', stop: 'Stopping channels…', reset: 'Resetting channels…', resolve: 'Resolving channels…' };

export function useChannelActions(connectionId: string, ownChannel: string | undefined, job: ObjectJob): { actions: (refresh: Refresh) => RowAction<ChannelRow>[]; dialog: ReactNode } {
  const [asking, setAsking] = useState<(Pending<ChannelRow> & { type: 'stop' | 'reset' | 'resolve' }) | undefined>();

  const run = (rows: ChannelRow[], change: ChannelChange, refresh: Refresh) =>
    void job.run(CHANNEL_TITLES[change.type], names(rows), (name) => errorOf(window.mqx.changeChannel(connectionId, name, change))).then(refresh);
  const ask = (type: 'stop' | 'reset' | 'resolve', label: string, title: string, refresh: Refresh): RowAction<ChannelRow> => ({
    label,
    title,
    button: true,
    enabled: (rows) => rows.every((c) => canChangeChannel(c, type)),
    run: (rows) => setAsking({ type, rows, refresh }),
  });

  const close = () => setAsking(undefined);
  const dialogProps = asking && {
    rows: asking.rows,
    onClose: close,
    onConfirm: (change: ChannelChange) => {
      close();
      run(asking.rows, change, asking.refresh);
    },
  };
  return {
    actions: (refresh) => [
      {
        label: 'Start',
        icon: 'start',
        button: true,
        enabled: (rows) => rows.some((c) => canChangeChannel(c, 'start')),
        run: (rows) =>
          run(
            rows.filter((c) => canChangeChannel(c, 'start')),
            { type: 'start' },
            refresh,
          ),
      },
      { ...ask('stop', 'Stop…', 'Stop the selected channels', refresh), icon: 'stop' },
      ask('reset', 'Reset…', 'Set the message sequence number. Not for AMQP, MQTT and server-connection channels', refresh),
      ask('resolve', 'Resolve…', 'Commit or back out messages in doubt. Only for sender, server and cluster-sender channels', refresh),
    ],
    dialog: dialogProps && (
      <>
        {asking.type === 'stop' && <StopChannelDialog ownChannel={ownChannel} {...dialogProps} />}
        {asking.type === 'reset' && <ResetChannelDialog {...dialogProps} />}
        {asking.type === 'resolve' && <ResolveChannelDialog {...dialogProps} />}
      </>
    ),
  };
}

// ---------------------------------------------------------------------------
// Listeners

export function useListenerActions(connectionId: string, job: ObjectJob): { actions: (refresh: Refresh) => RowAction<ListenerRow>[]; dialog: ReactNode } {
  const [stopping, setStopping] = useState<Pending<ListenerRow> | undefined>();
  const run = (rows: ListenerRow[], type: 'start' | 'stop', refresh: Refresh) =>
    void job.run(type === 'start' ? 'Starting listeners…' : 'Stopping listeners…', names(rows), (name) => errorOf(window.mqx.changeListener(connectionId, name, { type }))).then(refresh);
  const enabled = (rows: ListenerRow[]) => rows.every(canChangeListener);
  return {
    actions: (refresh) => [
      { label: 'Start', icon: 'start', button: true, enabled, run: (rows) => run(rows, 'start', refresh) },
      { label: 'Stop…', icon: 'stop', button: true, enabled, run: (rows) => setStopping({ rows, refresh }) },
    ],
    dialog: stopping && (
      <Dialog
        title="Stop listener"
        onClose={() => setStopping(undefined)}
        onSubmit={() => {
          setStopping(undefined);
          run(stopping.rows, 'stop', stopping.refresh);
        }}
      >
        <p>Are you sure you want to stop these listener(s)?</p>
        <Names rows={stopping.rows} />
        <p>Programs already connected stay connected, but nobody can connect through a stopped listener, including this app.</p>
        <Buttons submit="Yes" cancel="No" danger onClose={() => setStopping(undefined)} />
      </Dialog>
    ),
  };
}
