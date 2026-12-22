import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { recentFilter, recentParams, recentQueue } from '../shared/recent.ts';
import type { AppStatus, MenuCommand, MqError, QueueManagerDocument, RecentConnection, SettingsState } from '../shared/types.ts';
import { isDialogOpen } from './form.tsx';
import { MessageListView } from './MessageListView.tsx';
import { QueueManagerView } from './QueueManagerView.tsx';
import { QueuePicker } from './QueuePicker.tsx';
import { SettingsDialog } from './SettingsDialog.tsx';
import { ThemeSelect } from './ThemeSelect.tsx';
import { Welcome, type FormStart } from './Welcome.tsx';

/** An open tab. Message lists use the connection of the queue manager they were opened from. */
type OpenDocument = { id: string; title: string; qm: QueueManagerDocument } & ({ kind: 'queueManager' } | { kind: 'messages'; queue: string });

export function App() {
  const [status, setStatus] = useState<AppStatus | undefined>();
  const [state, setState] = useState<SettingsState | undefined>();
  const [documents, setDocuments] = useState<OpenDocument[]>([]);
  const [lost, setLost] = useState<ReadonlySet<string>>(new Set());
  const [active, setActive] = useState<string | 'welcome'>('welcome');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [formStart, setFormStart] = useState<FormStart>({ key: 0 });
  const [opening, setOpening] = useState<string | undefined>();
  /** Connected to open a queue, which is still to be chosen (CON-020). */
  const [choosingOn, setChoosingOn] = useState<QueueManagerDocument | undefined>();

  /** The same documents, for code that runs after an await. */
  const latest = useRef<OpenDocument[]>([]);
  const changeDocuments = (docs: OpenDocument[]) => {
    latest.current = docs;
    setDocuments(docs);
  };
  /** The connection stays as long as a tab uses it. */
  const release = (connectionId: string) => {
    if (!latest.current.some((d) => d.qm.connectionId === connectionId)) void window.mqx.closeQueueManager(connectionId);
  };

  const showForm = (start: Omit<FormStart, 'key'>) => {
    setFormStart((old) => ({ ...start, key: old.key + 1 }));
    setActive('welcome');
  };

  const open = (doc: OpenDocument) => {
    if (!latest.current.some((d) => d.id === doc.id)) changeDocuments([...latest.current, doc]);
    setActive(doc.id);
  };

  const opened = (doc: QueueManagerDocument) => {
    open({ kind: 'queueManager', id: doc.connectionId, title: doc.title, qm: doc });
    setFormStart((old) => ({ key: old.key + 1 })); // the next connection starts with an empty form
  };

  /** CON-023: a queue that is already open is activated, also when it was opened through another connection. */
  const browse = (qm: QueueManagerDocument, queue: string) => {
    const existing = latest.current.find(
      (d) => d.kind === 'messages' && d.queue === queue && d.qm.info.uniqueId === qm.info.uniqueId && !lost.has(d.qm.connectionId),
    );
    open(existing ?? { kind: 'messages', id: `${qm.connectionId}/${queue}`, title: `${queue}@${qm.info.name}`, qm, queue });
  };

  /** Opens a queue by name, after checking that it can be browsed. */
  const openQueue = async (qm: QueueManagerDocument, queue: string): Promise<MqError | undefined> => {
    const problem = await checkQueue(qm.connectionId, queue);
    if (problem) return problem;
    browse(qm, queue);
    void window.mqx.rememberQueue(qm.connectionId, queue);
    release(qm.connectionId); // the queue may be open already, through another connection
    setFormStart((old) => ({ key: old.key + 1 }));
    return undefined;
  };

  const connectedForQueue = async (qm: QueueManagerDocument, queue: string): Promise<MqError | undefined> => {
    if (queue === '') {
      setChoosingOn(qm);
      return undefined;
    }
    const problem = await openQueue(qm, queue);
    if (problem) release(qm.connectionId);
    return problem;
  };

  /** CON-032: open silently; ask with the filled-in form when a password is needed or opening fails. */
  const openRecent = async (recent: RecentConnection) => {
    if (opening !== undefined) return;
    const params = recentParams(recent);
    if (params.kind === 'remote' && params.userId) {
      showForm({ recent });
      return;
    }
    setOpening(recent.id);
    const queue = recentQueue(recent);
    const result = await window.mqx.openQueueManager({ params, filter: recentFilter(recent), target: queue === undefined ? 'queueManager' : 'queue' });
    const error = !result.ok ? result.error : queue === undefined ? undefined : await connectedForQueue(result.value, queue);
    setOpening(undefined);
    if (error) showForm({ recent, error });
    else if (result.ok && queue === undefined) opened(result.value);
  };

  const onCommand = useEffectEvent((command: MenuCommand) => {
    if (isDialogOpen()) return;
    if (command.type === 'settings') setSettingsOpen(true);
    else if (command.type === 'open') showForm({ target: command.target, mode: command.mode });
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

  const close = (closing: OpenDocument) => {
    const left = latest.current.filter((d) => d.id !== closing.id);
    const { connectionId } = closing.qm;
    changeDocuments(left);
    if (active === closing.id) setActive(left.some((d) => d.id === connectionId) ? connectionId : 'welcome');
    release(connectionId);
  };

  if (!status || !state) return null;
  const { settings, recentConnections, notice } = state;
  const current = documents.find((d) => d.id === active);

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
          <span key={d.id} className="doc-tab">
            <button role="tab" aria-selected={active === d.id} onClick={() => setActive(d.id)}>
              {d.title}
              {lost.has(d.qm.connectionId) ? ' (disconnected)' : ''}
            </button>
            <button className="close" aria-label={`Close ${d.title}`} onClick={() => close(d)}>
              ×
            </button>
          </span>
        ))}
      </nav>

      <main className="content">
        {/* Documents stay mounted while hidden, so each keeps its lists, filters and sorting. */}
        {documents.map((d) => {
          const common = { lost: lost.has(d.qm.connectionId), visible: d === current, settings };
          return d.kind === 'messages' ? (
            <MessageListView key={d.id} qm={d.qm} queue={d.queue} {...common} />
          ) : (
            <QueueManagerView key={d.id} doc={d.qm} onBrowse={(queue) => browse(d.qm, queue)} blocked={settingsOpen} {...common} />
          );
        })}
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
              onOpenQueue={connectedForQueue}
            />
          </>
        )}
      </main>

      {/* A document has its own status bar in this place. */}
      {!current && <footer className="statusbar">{`v${status.version} · ${status.platform}`}</footer>}
      {choosingOn && (
        <QueuePicker
          title={`Open queue on ${choosingOn.info.name}`}
          submit="Open"
          busyText="Opening…"
          connectionId={choosingOn.connectionId}
          onChoose={async (queue) => {
            const problem = await openQueue(choosingOn, queue);
            if (!problem) setChoosingOn(undefined);
            return problem;
          }}
          onClose={() => {
            setChoosingOn(undefined);
            release(choosingOn.connectionId);
          }}
        />
      )}
      {settingsOpen && <SettingsDialog settings={settings} onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}

async function checkQueue(connectionId: string, queue: string): Promise<MqError | undefined> {
  const result = await window.mqx.describeObjects(connectionId, 'queues', [queue]);
  if (!result.ok) return result.error;
  const row = result.value[0];
  if (row?.deleted) return { message: `Queue ${queue} does not exist`, details: {} };
  if (row?.type === 'remote' || row?.type === 'model') return { message: `The messages of ${queue} cannot be browsed: it is a ${row.type} queue`, details: {} };
  return undefined; // anything else shows when browsing
}

function ClientBadge({ status }: { status: AppStatus }) {
  const c = status.remoteClient;
  return (
    <span className={`badge ${c ? 'ok' : 'warn'}`} title={c?.root ?? ''}>
      {c ? `IBM MQ client: ${c.source}${c.version ? ` ${c.version}` : ''}` : 'IBM MQ client not found'}
    </span>
  );
}
