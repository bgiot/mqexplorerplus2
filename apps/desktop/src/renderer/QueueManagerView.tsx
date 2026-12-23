import { useState } from 'react';
import type { ObjectKind, QueueManagerDocument, Settings } from '../shared/types.ts';
import { OBJECT_KINDS } from './common.tsx';
import { ExplorerTab } from './explorer-tabs.tsx';
import { Icon } from './Icon.tsx';

/** Queue manager document (spec 04). */
export function QueueManagerView({
  doc,
  lost,
  visible,
  blocked,
  settings,
  onBrowse,
}: {
  doc: QueueManagerDocument;
  lost: boolean;
  visible: boolean;
  /** A modal dialog is open: no refresh by key or timer (EXP-011). */
  blocked: boolean;
  settings: Settings;
  onBrowse: (queue: string) => void;
}) {
  // CON-013: a static queue list hides the Channels and Listeners tabs.
  const kinds = doc.filter.kind === 'static' ? OBJECT_KINDS.filter((k) => k.kind === 'queues') : OBJECT_KINDS;
  const [tab, setTab] = useState<ObjectKind>('queues');
  // Each tab loads the first time it is shown, then stays mounted.
  const [visited, setVisited] = useState<ReadonlySet<ObjectKind>>(new Set(['queues']));

  // EXP-010: one switch per document; it refreshes whichever tab shows.
  const [autoRefresh, setAutoRefresh] = useState(false);

  const show = (kind: ObjectKind) => {
    setTab(kind);
    setVisited((v) => (v.has(kind) ? v : new Set(v).add(kind)));
  };

  return (
    <section className="qm" hidden={!visible}>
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
      <div className="subtabs" role="tablist" aria-label="Object types">
        {kinds.map((k) => (
          <button key={k.kind} role="tab" aria-selected={tab === k.kind} onClick={() => show(k.kind)}>
            <Icon name={k.kind} />
            {k.label}
          </button>
        ))}
      </div>
      {kinds
        .filter((k) => visited.has(k.kind))
        .map((k) => (
          <ExplorerTab key={k.kind} kind={k.kind} doc={doc} visible={visible && tab === k.kind} lost={lost} blocked={blocked} settings={settings} onBrowse={onBrowse} autoRefresh={autoRefresh} onAutoRefresh={setAutoRefresh} />
        ))}
    </section>
  );
}
