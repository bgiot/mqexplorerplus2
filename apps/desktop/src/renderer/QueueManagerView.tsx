import { useEffect, useState } from 'react';
import type { MqError } from '@mqx/mq-core';
import type { ObjectKind, QueueManagerDocument } from '../shared/types.ts';
import { ErrorText, OBJECT_KINDS } from './common.tsx';

type ListState = { status: 'loading' } | { status: 'done'; names: string[] } | { status: 'error'; error: MqError };

/** Queue manager document (spec 04), M0: object names per tab. Details and actions arrive in M1 and M3. */
export function QueueManagerView({ doc, lost }: { doc: QueueManagerDocument; lost: boolean }) {
  // CON-013: a static queue list hides the Channels and Listeners tabs.
  const kinds = doc.filter.kind === 'static' ? OBJECT_KINDS.filter((k) => k.kind === 'queues') : OBJECT_KINDS;
  const [tab, setTab] = useState<ObjectKind>('queues');
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (lost) return;
    let current = true;
    void window.mqx.listObjects(doc.connectionId, tab).then((result) => {
      if (current) setList(result.ok ? { status: 'done', names: result.value } : { status: 'error', error: result.error });
    });
    return () => {
      current = false;
    };
  }, [doc.connectionId, tab, lost, reload]);

  const show = (next: ObjectKind | 'refresh') => {
    setList({ status: 'loading' });
    if (next === 'refresh') setReload((n) => n + 1);
    else setTab(next);
  };

  return (
    <section className="qm">
      {lost && (
        <div className="banner warn" role="alert">
          Connection lost. Close this tab and open the queue manager again.
        </div>
      )}
      <div className="qm-head">
        <h2>{doc.title}</h2>
        <span className="muted">
          CCSID {doc.info.ccsid} · command queue {doc.info.commandInputQueue}
        </span>
      </div>
      <div className="subtabs" role="tablist">
        {kinds.map((k) => (
          <button key={k.kind} role="tab" aria-selected={tab === k.kind} onClick={() => show(k.kind)}>
            {k.label}
          </button>
        ))}
        <button className="refresh" onClick={() => show('refresh')} disabled={lost || list.status === 'loading'} title="Refresh (F5)">
          Refresh
        </button>
      </div>
      {list.status === 'loading' && <p className="muted">Loading…</p>}
      {list.status === 'error' && <ErrorText error={list.error} />}
      {list.status === 'done' && (
        <>
          <p className="muted">{list.names.length} object(s)</p>
          <ul className="names">
            {list.names.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
