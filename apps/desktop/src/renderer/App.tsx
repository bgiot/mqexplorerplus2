import { useCallback, useEffect, useEffectEvent, useState } from 'react';
import { recentFilter, recentParams } from '../shared/recent.ts';
import type { AppStatus, MenuCommand, QueueManagerDocument, RecentConnection, SettingsState } from '../shared/types.ts';
import { QueueManagerView } from './QueueManagerView.tsx';
import { SettingsDialog } from './SettingsDialog.tsx';
import { ThemeSelect } from './ThemeSelect.tsx';
import { Welcome, type FormStart } from './Welcome.tsx';

export function App() {
  const [status, setStatus] = useState<AppStatus | undefined>();
  const [state, setState] = useState<SettingsState | undefined>();
  const [documents, setDocuments] = useState<QueueManagerDocument[]>([]);
  const [lost, setLost] = useState<ReadonlySet<string>>(new Set());
  const [active, setActive] = useState<string | 'welcome'>('welcome');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [formStart, setFormStart] = useState<FormStart>({ key: 0 });
  const [opening, setOpening] = useState<string | undefined>();

  const showForm = (start: Omit<FormStart, 'key'>) => {
    setFormStart((old) => ({ ...start, key: old.key + 1 }));
    setActive('welcome');
  };

  const opened = useCallback((doc: QueueManagerDocument) => {
    setDocuments((docs) => (docs.some((d) => d.connectionId === doc.connectionId) ? docs : [...docs, doc]));
    setActive(doc.connectionId);
    setFormStart((old) => ({ key: old.key + 1 })); // the next connection starts with an empty form
  }, []);

  /** CON-032: open silently; ask with the filled-in form when a password is needed or opening fails. */
  const openRecent = async (recent: RecentConnection) => {
    if (opening !== undefined) return;
    const params = recentParams(recent);
    if (params.kind === 'remote' && params.userId) {
      showForm({ recent });
      return;
    }
    setOpening(recent.id);
    const result = await window.mqx.openQueueManager({ params, filter: recentFilter(recent) });
    setOpening(undefined);
    if (result.ok) opened(result.value);
    else showForm({ recent, error: result.error });
  };

  const onCommand = useEffectEvent((command: MenuCommand) => {
    if (settingsOpen) return; // modal
    if (command.type === 'settings') setSettingsOpen(true);
    else if (command.type === 'open') showForm({ mode: command.mode });
    else {
      const recent = state?.recentConnections.find((r) => r.id === command.id);
      if (recent) void openRecent(recent);
    }
  });

  useEffect(() => {
    void window.mqx.getStatus().then(setStatus);
    void window.mqx.getSettings().then(setState);
    const stops = [
      window.mqx.onConnectionLost((id) => setLost((s) => new Set(s).add(id))),
      window.mqx.onSettingsChanged((next) => {
        setState(next);
        void window.mqx.getStatus().then(setStatus); // the MQ client choice may have changed
      }),
      window.mqx.onMenuCommand((command) => onCommand(command)),
    ];
    return () => stops.forEach((stop) => stop());
  }, []);

  const close = useCallback(async (id: string) => {
    await window.mqx.closeQueueManager(id);
    setDocuments((docs) => docs.filter((d) => d.connectionId !== id));
    setActive('welcome');
  }, []);

  if (!status || !state) return null;
  const { settings, recentConnections, notice } = state;
  const current = documents.find((d) => d.connectionId === active);

  return (
    <div className="shell">
      <header className="topbar">
        <strong>MQ Explorer Plus</strong>
        <div className="topbar-right">
          <ClientBadge status={status} />
          <ThemeSelect settings={settings} />
          <button className="plain" onClick={() => setSettingsOpen(true)}>
            Settings
          </button>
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
          <QueueManagerView
            key={d.connectionId}
            doc={d}
            lost={lost.has(d.connectionId)}
            visible={d === current}
            blocked={settingsOpen}
            settings={settings}
          />
        ))}
        {!current && (
          <>
            {notice && (
              <div className="banner warn" role="alert">
                {notice}
              </div>
            )}
            <Welcome
              status={status}
              settings={settings}
              recentConnections={recentConnections}
              start={formStart}
              opening={opening}
              onOpenRecent={(r) => void openRecent(r)}
              onOpened={opened}
            />
          </>
        )}
      </main>

      <footer className="statusbar">{current ? current.info.connectionInfo : `v${status.version} · ${status.platform}`}</footer>
      {settingsOpen && <SettingsDialog settings={settings} onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}

function ClientBadge({ status }: { status: AppStatus }) {
  const c = status.remoteClient;
  return (
    <span className={`badge ${c ? 'ok' : 'warn'}`} title={c?.root ?? ''}>
      {c ? `IBM MQ client: ${c.source}${c.version ? ` ${c.version}` : ''}` : 'IBM MQ client not found'}
    </span>
  );
}
