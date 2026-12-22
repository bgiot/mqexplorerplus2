import { useState, type FormEvent } from 'react';
import { NO_FILTER, type MqError } from '@mqx/mq-core';
import { recentQueue } from '../shared/recent.ts';
import type { ConnectionParams, ObjectNameFilter, OpenTarget, QueueManagerDocument, Settings } from '../shared/types.ts';
import { ErrorText } from './common.tsx';
import type { FormStart } from './Welcome.tsx';

/** Open queue manager or queue form, spec 03 §2 and §3. `start` fills it in from a recent connection (CON-032). */
export function ConnectForm(props: {
  canRemote: boolean;
  canLocal: boolean;
  settings: Settings;
  start: FormStart;
  onOpened: (d: QueueManagerDocument) => void;
  onOpenQueue: (d: QueueManagerDocument, queue: string) => Promise<MqError | undefined>;
}) {
  const { recent } = props.start;
  const remote = recent && 'host' in recent ? recent : undefined;
  const wanted = recent ? (remote ? 'remote' : 'local') : props.start.mode;
  const [mode, setMode] = useState<'remote' | 'local'>(wanted ?? (props.canRemote || !props.canLocal ? 'remote' : 'local'));
  const [target, setTarget] = useState<OpenTarget>(props.start.target ?? (recent && recentQueue(recent) !== undefined ? 'queue' : 'queueManager'));
  const [queue, setQueue] = useState((recent && recentQueue(recent)) ?? '');
  const [queueManager, setQueueManager] = useState(recent?.queueManager ?? '');
  const [host, setHost] = useState(remote?.host ?? '');
  const [port, setPort] = useState(String(remote?.port ?? props.settings.defaultPort));
  const [channel, setChannel] = useState(remote?.channel ?? props.settings.defaultChannel);
  const [userId, setUserId] = useState(remote?.userId ?? '');
  const [password, setPassword] = useState('');
  const [filterMode, setFilterMode] = useState<'prefix' | 'static'>(recent && 'queues' in recent.filter ? 'static' : 'prefix');
  const [prefix, setPrefix] = useState(recent && 'prefix' in recent.filter ? recent.filter.prefix : '');
  const [staticNames, setStaticNames] = useState(recent && 'queues' in recent.filter ? recent.filter.queues.join('\n') : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MqError | undefined>(props.start.error);

  const names = staticNames.split(/[\s,]+/u).filter((n) => n !== '');
  const portNumber = Number(port);
  const valid =
    (mode === 'local' ? props.canLocal : props.canRemote && queueManager !== '' && host !== '' && channel !== '' &&
      Number.isInteger(portNumber) && portNumber >= 1 && portNumber <= 65535) &&
    (target === 'queue' || filterMode === 'prefix' || names.length > 0); // CON-011

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid || busy) return;
    const params: ConnectionParams =
      mode === 'local'
        ? { kind: 'local', queueManager }
        : { kind: 'remote', queueManager, host, port: portNumber, channel, ...(userId ? { userId, password } : {}) };
    const filter: ObjectNameFilter = target === 'queue' ? NO_FILTER : filterMode === 'prefix' ? { kind: 'prefix', prefix } : { kind: 'static', names };
    setBusy(true);
    setError(undefined);
    const result = await window.mqx.openQueueManager({ params, filter, target });
    if (result.ok && target === 'queue') {
      const problem = await props.onOpenQueue(result.value, queue.trim());
      setBusy(false);
      setError(problem);
      if (!problem) setPassword('');
      return;
    }
    setBusy(false);
    if (result.ok) {
      setPassword(''); // never kept in the page longer than needed
      props.onOpened(result.value);
    } else {
      setError(result.error); // CON-010: dialog stays open
    }
  }

  return (
    <form className="card connect" onSubmit={(e) => void submit(e)} aria-busy={busy}>
      <h2>{target === 'queue' ? 'Open queue' : 'Open queue manager'}</h2>
      <div className="segmented" role="radiogroup" aria-label="What to open">
        <label>
          <input type="radio" checked={target === 'queueManager'} onChange={() => setTarget('queueManager')} /> Whole queue manager
        </label>
        <label>
          <input type="radio" checked={target === 'queue'} onChange={() => setTarget('queue')} /> One queue
        </label>
      </div>
      <div className="segmented" role="radiogroup" aria-label="Connection type">
        <label>
          <input type="radio" checked={mode === 'remote'} disabled={!props.canRemote} onChange={() => setMode('remote')} /> Remote
        </label>
        <label title={props.canLocal ? '' : 'No local IBM MQ installation found'}>
          <input type="radio" checked={mode === 'local'} disabled={!props.canLocal} onChange={() => setMode('local')} /> Local
        </label>
      </div>

      <label>
        Queue manager{mode === 'local' ? ' (empty: default)' : ''}
        <input value={queueManager} onChange={(e) => setQueueManager(e.target.value)} maxLength={48} autoFocus={!remote?.userId} />
      </label>

      {mode === 'remote' && (
        <>
          <div className="row">
            <label className="grow">
              Host
              <input value={host} onChange={(e) => setHost(e.target.value)} maxLength={255} />
            </label>
            <label className="narrow">
              Port
              <input value={port} onChange={(e) => setPort(e.target.value)} inputMode="numeric" />
            </label>
          </div>
          <label>
            Channel
            <input value={channel} onChange={(e) => setChannel(e.target.value)} maxLength={20} />
          </label>
          <div className="row">
            <label className="grow">
              User ID (optional)
              <input value={userId} onChange={(e) => setUserId(e.target.value)} autoComplete="off" />
            </label>
            <label className="grow">
              Password
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} disabled={!userId} autoComplete="off" autoFocus={Boolean(remote?.userId)} />
            </label>
          </div>
        </>
      )}

      {target === 'queue' ? (
        <label>
          Queue (empty: choose from a list)
          <input value={queue} onChange={(e) => setQueue(e.target.value)} maxLength={48} />
        </label>
      ) : (
      <fieldset>
        <legend>Object filter</legend>
        <label>
          <input type="radio" checked={filterMode === 'prefix'} onChange={() => setFilterMode('prefix')} /> By name prefix
        </label>
        {filterMode === 'prefix' && <input aria-label="Name prefix" value={prefix} onChange={(e) => setPrefix(e.target.value)} maxLength={48} />}
        <label>
          <input type="radio" checked={filterMode === 'static'} onChange={() => setFilterMode('static')} /> Static queue list
        </label>
        {filterMode === 'static' && (
          <textarea aria-label="Queue names" placeholder="Queue names, comma or line separated" value={staticNames} onChange={(e) => setStaticNames(e.target.value)} rows={3} />
        )}
      </fieldset>
      )}

      <ErrorText error={error} />
      <button type="submit" disabled={!valid || busy}>
        {busy ? 'Connecting…' : 'Open'}
      </button>
    </form>
  );
}
