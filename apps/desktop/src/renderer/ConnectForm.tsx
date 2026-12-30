import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { NO_FILTER, type MqError } from '@mqx/mq-core';
import { connectionHint } from '../shared/connection-hint.ts';
import { isRemote, recentQueue } from '../shared/recent.ts';
import type { ConnectionParams, ConnectRequest, ObjectNameFilter, OpenTarget, Settings } from '../shared/types.ts';
import { AdvancedFields, advancedParams, toAdvanced, type Advanced } from './AdvancedFields.tsx';
import { ErrorText } from './common.tsx';
import { checkConnection } from './connect-check.ts';
import { Entry, Lock, useFormCheck } from './form.tsx';
import type { ConnectOutcome, FormStart } from './StartPage.tsx';

/** Open queue manager or queue form, spec 03 §2 and §3. `start` fills it in from a recent connection (CON-032). */
export function ConnectForm(props: {
  canRemote: boolean;
  canLocal: boolean;
  onMac: boolean;
  /** A queue manager of this computer, when there is any: the form then starts with a local connection (CON-003). */
  localQueueManager: string | undefined;
  settings: Settings;
  /** Ids of recent connections with a saved password. */
  savedPasswords: readonly string[];
  cannotSavePasswords: string | undefined;
  start: FormStart;
  /** Connecting: only Cancel works meanwhile (UI-031). */
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onConnect: (request: ConnectRequest, queue: string) => Promise<ConnectOutcome>;
  onCancel: () => void;
}) {
  const { busy, onBusy: setBusy } = props;
  const { recent } = props.start;
  const remote = recent && isRemote(recent) ? recent : undefined;
  const direct = remote?.ccdtUrl === undefined ? remote : undefined;
  const saved = recent !== undefined && props.savedPasswords.includes(recent.id);
  /** Nothing left to fill in: Enter connects. The page stays where it is, so the top of a long form is in view. */
  const [complete] = useState(recent !== undefined && (!remote?.userId || saved));
  const openButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (complete) openButton.current?.focus({ preventScroll: true });
  }, [complete]);
  const wanted = recent ? (remote ? 'remote' : 'local') : props.start.mode;
  const local = props.localQueueManager ?? '';
  const [mode, setMode] = useState<'remote' | 'local'>(wanted ?? (props.canLocal && (local !== '' || !props.canRemote) ? 'local' : 'remote'));
  const [target, setTarget] = useState<OpenTarget>(props.start.target ?? (recent && recentQueue(recent) !== undefined ? 'queue' : 'queueManager'));
  const [queue, setQueue] = useState((recent && recentQueue(recent)) ?? '');
  const [queueManager, setQueueManager] = useState(recent?.queueManager ?? (mode === 'local' ? local : ''));
  const [host, setHost] = useState(direct?.host ?? '');
  const [port, setPort] = useState(String(direct?.port ?? props.settings.defaultPort));
  const [channel, setChannel] = useState(direct?.channel ?? props.settings.defaultChannel);
  const [userId, setUserId] = useState(remote?.userId ?? '');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(saved);
  const [advanced, setAdvanced] = useState<Advanced>(() => toAdvanced(remote ?? {}));
  const changeAdvanced = (patch: Partial<Advanced>) => setAdvanced((a) => ({ ...a, ...patch }));
  /** Of the last attempt, for the hint with its error. */
  const [tried, setTried] = useState<ConnectionParams | undefined>();
  const [filterMode, setFilterMode] = useState<'prefix' | 'static'>(recent && 'queues' in recent.filter ? 'static' : 'prefix');
  const [prefix, setPrefix] = useState(recent && 'prefix' in recent.filter ? recent.filter.prefix : '');
  const [staticNames, setStaticNames] = useState(recent && 'queues' in recent.filter ? recent.filter.queues.join('\n') : '');
  const [error, setError] = useState<MqError | undefined>();

  const names = staticNames.split(/[\s,]+/u).filter((n) => n !== '');
  const { missing, wrong, valid } = checkConnection({ mode, target, queueManager, host, port, channel, filterMode, names, advanced });
  const { formRef, showMissing, passes, restart } = useFormCheck(valid);
  const errors = showMissing ? { ...missing, ...wrong } : wrong;
  const namesErrorId = useId();
  /** Without MQ there is nothing to connect with, whatever is filled in. */
  const available = mode === 'local' ? props.canLocal : props.canRemote;

  /** The proposed name goes with the local connection only; a name the user typed stays. */
  const changeMode = (next: 'remote' | 'local') => {
    setMode(next);
    restart();
    if (next === 'local' && queueManager === '') setQueueManager(local);
    if (next === 'remote' && queueManager === local) setQueueManager('');
  };

  const changeTarget = (next: OpenTarget) => {
    setTarget(next);
    restart();
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!available || busy || !passes()) return;
    const params: ConnectionParams =
      mode === 'local'
        ? { kind: 'local', queueManager }
        : { kind: 'remote', queueManager, ...(userId ? { userId, password } : {}), ...advancedParams(advanced, { host, port: Number(port), channel }) };
    const filter: ObjectNameFilter = target === 'queue' ? NO_FILTER : filterMode === 'prefix' ? { kind: 'prefix', prefix } : { kind: 'static', names };
    setBusy(true);
    setError(undefined);
    const outcome = await props.onConnect({ params, filter, target, ...(mode === 'remote' ? { remember, useSaved: saved } : {}) }, target === 'queue' ? queue.trim() : '');
    setBusy(false);
    if (outcome === 'cancelled') return; // all stays as typed
    if (outcome === 'opened') {
      setPassword(''); // never kept in the page longer than needed
      changeAdvanced({ keyRepositoryPassword: '' });
      setTried(undefined);
    } else {
      setTried(withoutSecrets(params));
      setError(outcome); // CON-010: dialog stays open
    }
  }

  const hint = error && connectionHint(error, tried, props.onMac);

  return (
    <form ref={formRef} className="card connect" onSubmit={(e) => void submit(e)} aria-busy={busy}>
      <h2>{target === 'queue' ? 'Open queue' : 'Open queue manager'}</h2>
      <Lock on={busy}>
        <div className="segmented" role="radiogroup" aria-label="What to open">
          <label>
            <input type="radio" checked={target === 'queueManager'} onChange={() => changeTarget('queueManager')} /> Whole queue manager
          </label>
          <label>
            <input type="radio" checked={target === 'queue'} onChange={() => changeTarget('queue')} /> One queue
          </label>
        </div>
        <div className="segmented" role="radiogroup" aria-label="Connection type">
          <label>
            <input type="radio" checked={mode === 'remote'} disabled={!props.canRemote} onChange={() => changeMode('remote')} /> Remote
          </label>
          <label title={props.canLocal ? '' : 'No local IBM MQ installation found'}>
            <input type="radio" checked={mode === 'local'} disabled={!props.canLocal} onChange={() => changeMode('local')} /> Local
          </label>
        </div>

        <Entry label={mode === 'local' ? 'Queue manager (empty: default)' : 'Queue manager'} error={errors.queueManager}>
          {(aria) => <input {...aria} value={queueManager} onChange={(e) => setQueueManager(e.target.value)} maxLength={48} autoFocus={!recent} />}
        </Entry>

        {mode === 'remote' && (
          <>
            {!advanced.ccdt && (<>
            <div className="row">
              <Entry label="Host" className="grow" error={errors.host}>
                {(aria) => <input {...aria} value={host} onChange={(e) => setHost(e.target.value)} maxLength={255} />}
              </Entry>
              <Entry label="Port" className="narrow" error={errors.port}>
                {(aria) => <input {...aria} value={port} onChange={(e) => setPort(e.target.value)} inputMode="numeric" />}
              </Entry>
            </div>
            <Entry label="Channel" error={errors.channel}>
              {(aria) => <input {...aria} value={channel} onChange={(e) => setChannel(e.target.value)} maxLength={20} />}
            </Entry>
            </>)}
            <div className="row">
              <label className="grow">
                User ID (optional)
                <input value={userId} onChange={(e) => setUserId(e.target.value)} autoComplete="off" />
              </label>
              <label className="grow">
                Password
                <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} disabled={!userId} placeholder={saved ? 'Saved' : ''} autoComplete="off" autoFocus={Boolean(remote?.userId) && !saved} />
              </label>
            </div>
            {(userId || advanced.tls) && (
              <label className="check" title={props.cannotSavePasswords ?? 'Encrypted by the operating system. Removed with the recent connection.'}>
                <input type="checkbox" checked={remember} disabled={props.cannotSavePasswords !== undefined} onChange={(e) => setRemember(e.target.checked)} /> Remember password
                {props.cannotSavePasswords && <span className="muted">{props.cannotSavePasswords}</span>}
              </label>
            )}
            <AdvancedFields value={advanced} errors={errors} savedPassword={saved} onChange={changeAdvanced} />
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
            <textarea
              aria-label="Queue names"
              aria-invalid={errors.names !== undefined}
              aria-describedby={namesErrorId}
              placeholder="Queue names, comma or line separated"
              value={staticNames}
              onChange={(e) => setStaticNames(e.target.value)}
              rows={3}
            />
          )}
          <span id={namesErrorId} className="error field-error">
            {errors.names}
          </span>
        </fieldset>
        )}
      </Lock>

      <ErrorText error={error} />
      {hint && (
        <p className="hint">
          {hint}
          {error?.reasonCode === 2035 && (
            <>
              {' '}
              <a href="https://github.com/bgiot/mqexplorerplus2/blob/main/docs/user-guide/zos.md" target="_blank" rel="noreferrer">
                Connecting to z/OS
              </a>
            </>
          )}
        </p>
      )}
      <div className="row">
        <Lock on={busy}>
          <button ref={openButton} type="submit" disabled={!available} title={available ? undefined : mode === 'local' ? 'No local IBM MQ installation found' : 'No IBM MQ client found'}>
            {busy ? 'Connecting…' : 'Open'}
          </button>
        </Lock>
        {busy && (
          <button type="button" className="plain" onClick={props.onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

/** The hint does not need them. */
const withoutSecrets = (params: ConnectionParams): ConnectionParams => {
  if (params.kind === 'local') return params;
  const { password: _, ...rest } = params;
  return rest.tls ? { ...rest, tls: { ...rest.tls, keyRepositoryPassword: undefined } } : rest;
};
