import { useCallback, useEffect, useState } from 'react';
import type { AppStatus, QueueManagerDocument } from '../shared/types.ts';
import { ConnectForm } from './ConnectForm.tsx';
import { QueueManagerView } from './QueueManagerView.tsx';
import { ThemeSelect } from './ThemeSelect.tsx';

export function App() {
  const [status, setStatus] = useState<AppStatus | undefined>();
  const [documents, setDocuments] = useState<QueueManagerDocument[]>([]);
  const [lost, setLost] = useState<ReadonlySet<string>>(new Set());
  const [active, setActive] = useState<string | 'welcome'>('welcome');

  useEffect(() => {
    void window.mqx.getStatus().then(setStatus);
    return window.mqx.onConnectionLost((id) => setLost((s) => new Set(s).add(id)));
  }, []);

  const opened = useCallback((doc: QueueManagerDocument) => {
    setDocuments((docs) => (docs.some((d) => d.connectionId === doc.connectionId) ? docs : [...docs, doc]));
    setActive(doc.connectionId);
  }, []);

  const close = useCallback(async (id: string) => {
    await window.mqx.closeQueueManager(id);
    setDocuments((docs) => docs.filter((d) => d.connectionId !== id));
    setActive('welcome');
  }, []);

  const current = documents.find((d) => d.connectionId === active);

  return (
    <div className="shell">
      <header className="topbar">
        <strong>MQ Explorer Plus</strong>
        <div className="topbar-right">
          <ClientBadge status={status} />
          <ThemeSelect />
        </div>
      </header>

      <nav className="doc-tabs" role="tablist" aria-label="Open documents">
        <button role="tab" aria-selected={active === 'welcome'} onClick={() => setActive('welcome')}>
          Welcome
        </button>
        {documents.map((d) => (
          <span key={d.connectionId} className="doc-tab">
            <button role="tab" aria-selected={active === d.connectionId} onClick={() => setActive(d.connectionId)}>
              {d.title}
              {lost.has(d.connectionId) ? ' (disconnected)' : ''}
            </button>
            <button className="close" aria-label={`Close ${d.title}`} onClick={() => void close(d.connectionId)}>
              ×
            </button>
          </span>
        ))}
      </nav>

      <main className="content">
        {/* Documents stay mounted while hidden, so each keeps its lists, filters and sorting. */}
        {documents.map((d) => (
          <QueueManagerView key={d.connectionId} doc={d} lost={lost.has(d.connectionId)} visible={d === current} />
        ))}
        {!current && <Welcome status={status} onOpened={opened} />}
      </main>

      <footer className="statusbar">{current ? current.info.connectionInfo : status ? `v${status.version} · ${status.platform}` : ''}</footer>
    </div>
  );
}

function ClientBadge({ status }: { status: AppStatus | undefined }) {
  if (!status) return null;
  const c = status.remoteClient;
  return (
    <span className={`badge ${c ? 'ok' : 'warn'}`} title={c?.root ?? ''}>
      {c ? `IBM MQ client: ${c.source}${c.version ? ` ${c.version}` : ''}` : 'IBM MQ client not found'}
    </span>
  );
}

function Welcome({ status, onOpened }: { status: AppStatus | undefined; onOpened: (d: QueueManagerDocument) => void }) {
  if (!status) return <p>Loading…</p>;
  return (
    <div className="welcome">
      {!status.remoteClient && (
        <div className="banner warn" role="alert">
          <strong>IBM MQ client not found.</strong> Remote connections need the IBM MQ C client.
          {status.platform.startsWith('darwin')
            ? ' On macOS, install the IBM MQ toolkit for Mac in /opt/mqm.'
            : ' Install an IBM MQ client, or use a build that bundles it.'}{' '}
          To point at another folder, start the app with MQX_MQ_CLIENT set to it.
        </div>
      )}
      <ConnectForm canRemote={status.remoteClient !== null} canLocal={status.localInstallation !== null} onOpened={onOpened} />
    </div>
  );
}
