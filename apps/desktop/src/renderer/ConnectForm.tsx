import { useState, type FormEvent } from 'react';
import type { MqError } from '@mqx/mq-core';
import type { ConnectionParams, ObjectNameFilter, QueueManagerDocument } from '../shared/types.ts';
import { ErrorText } from './common.tsx';

/** Open queue manager dialog, spec 03 §2. Defaults from settings arrive in M1 (1414, SYSTEM.ADMIN.SVRCONN). */
export function ConnectForm(props: { canRemote: boolean; canLocal: boolean; onOpened: (d: QueueManagerDocument) => void }) {
  const [mode, setMode] = useState<'remote' | 'local'>(props.canRemote || !props.canLocal ? 'remote' : 'local');
  const [queueManager, setQueueManager] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('1414');
  const [channel, setChannel] = useState('SYSTEM.ADMIN.SVRCONN');
  const [userId, setUserId] = useState('');
  const [password, setPassword] = useState('');
  const [filterMode, setFilterMode] = useState<'prefix' | 'static'>('prefix');
  const [prefix, setPrefix] = useState('');
  const [staticNames, setStaticNames] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MqError | undefined>();

  const names = staticNames.split(/[\s,]+/u).filter((n) => n !== '');
  const portNumber = Number(port);
  const valid =
    (mode === 'local' ? props.canLocal : props.canRemote && queueManager !== '' && host !== '' && channel !== '' &&
      Number.isInteger(portNumber) && portNumber >= 1 && portNumber <= 65535) &&
    (filterMode === 'prefix' || names.length > 0); // CON-011

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid || busy) return;
    const params: ConnectionParams =
      mode === 'local'
        ? { kind: 'local', queueManager }
        : { kind: 'remote', queueManager, host, port: portNumber, channel, ...(userId ? { userId, password } : {}) };
    const filter: ObjectNameFilter = filterMode === 'prefix' ? { kind: 'prefix', prefix } : { kind: 'static', names };
    setBusy(true);
    setError(undefined);
    const result = await window.mqx.openQueueManager({ params, filter });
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
      <h2>Open queue manager</h2>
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
        <input value={queueManager} onChange={(e) => setQueueManager(e.target.value)} maxLength={48} autoFocus />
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
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} disabled={!userId} autoComplete="off" />
            </label>
          </div>
        </>
      )}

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

      <ErrorText error={error} />
      <button type="submit" disabled={!valid || busy}>
        {busy ? 'Connecting…' : 'Open'}
      </button>
    </form>
  );
}
