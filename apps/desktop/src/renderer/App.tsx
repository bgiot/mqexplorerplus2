import { useEffect, useEffectEvent, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import type { AppStatus, ConnectRequest, MenuCommand, MqError, PasswordQuestion, QueueManagerDocument, SettingsState } from '../shared/types.ts';
import { wantsPrereleases } from '../shared/versions.ts';
import { Icon, type IconName } from './Icon.tsx';
import { Menu, type MenuPosition } from './Menu.tsx';
import { MessageListView } from './MessageListView.tsx';
import { NEW_PARSER, ParserEditor, type EditorState } from './ParserEditor.tsx';
import { Dialog, isDialogOpen, Lock } from './form.tsx';
import { QueueManagerView } from './QueueManagerView.tsx';
import { QueuePicker } from './QueuePicker.tsx';
import { ReconnectDialog, type LostConnection, type Reconnecting, type TypedPasswords } from './reconnect.tsx';
import { hasRunningJob, TabId } from './running-jobs.ts';
import { SettingsDialog } from './SettingsDialog.tsx';
import { NewVersionLine, UpdateDialog } from './updates.tsx';
import { V1Offer, V1Result, type ImportOutcome } from './V1Import.tsx';
import { StartPage, type ConnectOutcome, type FormStart } from './StartPage.tsx';
import { dropIndex, moveTab } from './tab-order.ts';
import { useLongWork } from './tab-work.ts';

/** An open tab. Message lists use the connection of the queue manager they were opened from. */
type OpenDocument = { id: string; title: string } & (
  | { kind: 'queueManager'; qm: QueueManagerDocument }
  | { kind: 'messages'; qm: QueueManagerDocument; queue: string }
  | { kind: 'parserEditor'; changed: boolean }
);
const connectionOf = (d: OpenDocument): string | undefined => ('qm' in d ? d.qm.connectionId : undefined);

const DOCUMENT_ICONS: Record<OpenDocument['kind'], IconName> = { queueManager: 'server', messages: 'mail', parserEditor: 'code' };

export function App() {
  const [status, setStatus] = useState<AppStatus | undefined>();
  const [state, setState] = useState<SettingsState | undefined>();
  const [documents, setDocuments] = useState<OpenDocument[]>([]);
  /** Connections that were lost, and how reconnecting goes (CON-063). */
  const [lost, setLost] = useState<ReadonlyMap<string, Reconnecting>>(new Map());
  /** To reconnect, these passwords must be typed. */
  const [asking, setAsking] = useState<{ doc: QueueManagerDocument; question: PasswordQuestion } | undefined>();
  const [active, setActive] = useState<string | 'start'>('start');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [updatesOpen, setUpdatesOpen] = useState(false);
  /** The line about this version was closed: it comes back when the app starts again. */
  const [closedVersion, setClosedVersion] = useState<string | undefined>();
  const [formStart, setFormStart] = useState<FormStart>({ key: 0 });
  const [imported, setImported] = useState<ImportOutcome | undefined>();
  /** One connection at a time from the Start page, which waits for it (UI-031). */
  const [connecting, setConnecting] = useState(false);
  const attempt = useRef<AbortController | undefined>(undefined);
  /** Tabs about to be closed, of which some would lose something. */
  const [closing, setClosing] = useState<{ all: OpenDocument[]; next: string | undefined; warnings: string[] } | undefined>();
  const [tabMenu, setTabMenu] = useState<{ doc: OpenDocument | undefined; at: MenuPosition } | undefined>();
  /** The tab being dragged, and where it would go. */
  const [drag, setDrag] = useState<{ id: string; to?: number | undefined } | undefined>();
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
    if (!latest.current.some((d) => connectionOf(d) === connectionId)) void window.mqx.closeQueueManager(connectionId);
  };

  const markLost = (connectionId: string, how: Reconnecting) => setLost((old) => new Map(old).set(connectionId, how));
  /** A document that main gives is connected: this ends the state of one that was lost. */
  const isConnected = (qm: QueueManagerDocument) => {
    setLost((old) => new Map([...old].filter(([id]) => id !== qm.connectionId)));
    changeDocuments(latest.current.map((d) => ('qm' in d && d.qm.connectionId === qm.connectionId ? { ...d, qm } : d)));
  };
  /** Reconnecting that the user stopped: its error says nothing new. */
  const cancelled = useRef(new Set<string>());
  const reconnect = async (doc: QueueManagerDocument, typed: TypedPasswords = {}) => {
    const { connectionId } = doc;
    cancelled.current.delete(connectionId);
    markLost(connectionId, { connecting: true });
    const result = await window.mqx.reconnect({ connectionId, ...typed });
    if (!latest.current.some((d) => connectionOf(d) === connectionId)) return; // closed meanwhile
    if (!result.ok) markLost(connectionId, { connecting: false, error: cancelled.current.has(connectionId) ? undefined : result.error });
    else if ('doc' in result.value) isConnected(result.value.doc);
    else {
      markLost(connectionId, { connecting: false });
      setAsking({ doc, question: result.value });
    }
  };

  const showForm = (start: Omit<FormStart, 'key'>) => {
    setFormStart((old) => ({ ...start, key: old.key + 1 }));
    setActive('start');
  };

  const open = (doc: OpenDocument) => {
    if (!latest.current.some((d) => d.id === doc.id)) changeDocuments([...latest.current, doc]);
    setActive(doc.id);
  };

  const opened = (doc: QueueManagerDocument) => {
    open({ kind: 'queueManager', id: doc.connectionId, title: doc.title, qm: doc });
    setFormStart((old) => ({ key: old.key + 1 })); // the next connection starts with an empty form
  };

  const editorChanged = (id: string, { name, changed }: EditorState) =>
    changeDocuments(latest.current.map((d) => (d.id === id && d.kind === 'parserEditor' ? { ...d, title: name ?? NEW_PARSER, changed } : d)));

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
    if (!problem) openChecked(qm, queue);
    return problem;
  };
  const openChecked = (qm: QueueManagerDocument, queue: string) => {
    browse(qm, queue);
    void window.mqx.rememberQueue(qm.connectionId, queue);
    release(qm.connectionId); // the queue may be open already, through another connection
    setFormStart((old) => ({ key: old.key + 1 }));
  };

  /** Connects and opens what was asked for. An empty queue name means it is still to be chosen (CON-020). */
  const connect = async (request: ConnectRequest, queue: string): Promise<ConnectOutcome> => {
    const { signal } = (attempt.current = new AbortController());
    const cancelled = new Promise<'cancelled'>((resolve) => signal.addEventListener('abort', () => resolve('cancelled')));
    const result = await window.mqx.openQueueManager(request);
    if (!result.ok) return signal.aborted ? 'cancelled' : result.error;
    const qm = result.value;
    isConnected(qm);
    if (!signal.aborted && request.target === 'queueManager') {
      opened(qm);
      return 'opened';
    }
    if (!signal.aborted && queue === '') {
      setChoosingOn(qm);
      return 'opened';
    }
    const problem = signal.aborted ? 'cancelled' : await Promise.race([checkQueue(qm.connectionId, queue), cancelled]);
    if (problem) {
      release(qm.connectionId);
      return problem;
    }
    openChecked(qm, queue);
    return 'opened';
  };
  /** The form shows the error, also when the user went to another tab meanwhile. */
  const connectFromForm = async (request: ConnectRequest, queue: string): Promise<ConnectOutcome> => {
    const outcome = await connect(request, queue);
    if (typeof outcome === 'object') setActive('start');
    return outcome;
  };
  /** CON-010 */
  const cancelConnecting = () => {
    attempt.current?.abort();
    void window.mqx.cancelConnecting();
  };

  const importV1 = async (choose: boolean) => {
    const result = await window.mqx.importV1(choose);
    if (result.ok && result.value === null) return;
    setImported(result.ok ? (result.value ? { done: result.value } : undefined) : { error: result.error.message });
    setActive('start');
  };

  const onCommand = useEffectEvent((command: MenuCommand) => {
    if (isDialogOpen()) return;
    if (connecting && (command.type === 'open' || command.type === 'openRecent' || command.type === 'importV1')) setActive('start');
    else if (command.type === 'settings') setSettingsOpen(true);
    else if (command.type === 'checkForUpdates') setUpdatesOpen(true);
    else if (command.type === 'parserEditor') open({ kind: 'parserEditor', id: crypto.randomUUID(), title: NEW_PARSER, changed: false });
    else if (command.type === 'importV1') void importV1(true);
    else if (command.type === 'open') showForm({ target: command.target, mode: command.mode });
    else if (command.type === 'openRecent') {
      const recent = state?.recentConnections.find((r) => r.id === command.id);
      if (recent) showForm({ recent }); // CON-032
    }
  });

  useEffect(() => {
    void window.mqx.getStatus().then(setStatus);
    void window.mqx.getSettings().then(setState);
    const stops = [
      window.mqx.onConnectionLost((id) => setLost((old) => new Map(old).set(id, { connecting: false }))),
      window.mqx.onSettingsChanged((next) => {
        setState(next);
        void window.mqx.getStatus().then(setStatus); // the MQ client choice may have changed
      }),
      window.mqx.onMenuCommand((command) => onCommand(command)),
    ];
    return () => stops.forEach((stop) => stop());
  }, []);

  /** `next`: the tab to show afterwards. */
  const close = (docs: readonly OpenDocument[], next?: string) => {
    const ids = new Set(docs.map((d) => d.id));
    const left = latest.current.filter((d) => !ids.has(d.id));
    changeDocuments(left);
    const current = docs.find((d) => d.id === active);
    if (next !== undefined) setActive(next);
    else if (current) setActive(left.find((d) => d.id === connectionOf(current))?.id ?? 'start');
    for (const id of new Set(docs.map(connectionOf))) if (id !== undefined) release(id);
  };

  /** Asks first when an action is running (CON-061) or changes are not saved. */
  const askToClose = (docs: OpenDocument[], next?: string) => {
    const warnings = docs.flatMap((d) => {
      if (d.kind === 'parserEditor') return d.changed ? [`The changes in ${d.title} are not saved and will be lost.`] : [];
      return hasRunningJob(d.id) ? [`An action is still running in ${d.title}. It will be stopped.`] : [];
    });
    if (warnings.length > 0) setClosing({ all: docs, next, warnings });
    else close(docs, next);
  };

  const unsaved = documents.some((d) => d.kind === 'parserEditor' && d.changed);
  useEffect(() => void window.mqx.setUnsaved(unsaved), [unsaved]);

  const longWork = useLongWork();
  useEffect(() => void window.mqx.setProgress(longWork.progress), [longWork.progress]);

  const shown = documents.find((d) => d.id === active);
  const shownKind = shown && !lost.has(connectionOf(shown) ?? '') ? shown.kind : undefined;
  useEffect(() => void window.mqx.setReadAgain(shownKind === 'queueManager' ? ['refresh', 'reload'] : shownKind === 'messages' ? ['refresh'] : []), [shownKind]);

  const openTabMenu = (e: MouseEvent, doc: OpenDocument | undefined) => {
    e.preventDefault();
    setTabMenu({ doc, at: { x: e.clientX, y: e.clientY } });
  };

  const move = (id: string, to: number) => changeDocuments(moveTab(latest.current, id, to));
  const dragOver = (e: DragEvent<HTMLElement>) => {
    if (!drag) return; // something else, such as a file
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const places = Array.from(e.currentTarget.querySelectorAll('.doc-tab'), (tab) => tab.getBoundingClientRect());
    const to = dropIndex(places, e.clientX);
    if (to !== drag.to) setDrag({ ...drag, to });
  };
  const dragLeave = (e: DragEvent<HTMLElement>) => {
    if (drag && !(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setDrag({ id: drag.id });
  };
  const drop = (e: DragEvent<HTMLElement>) => {
    if (!drag) return;
    e.preventDefault();
    if (drag.to !== undefined) move(drag.id, drag.to);
    setDrag(undefined);
  };
  /** Shows where the dragged tab would go, unless it would stay where it is. */
  const dropMark = (index: number): string => {
    const from = documents.findIndex((d) => d.id === drag?.id);
    if (drag?.to === undefined || drag.to === from || drag.to === from + 1) return '';
    if (drag.to === index) return ' drop-before';
    return drag.to === documents.length && index === documents.length - 1 ? ' drop-after' : '';
  };

  if (!status || !state) return null;
  const { settings, recentConnections, notice, newVersion } = state;
  const menuIndex = documents.findIndex((d) => d.id === tabMenu?.doc?.id);
  const lostConnection = (d: OpenDocument): LostConnection | undefined => {
    const how = 'qm' in d ? lost.get(d.qm.connectionId) : undefined;
    if (!how || !('qm' in d)) return undefined;
    return {
      ...how,
      onReconnect: () => void reconnect(d.qm),
      onCancel: () => {
        cancelled.current.add(d.qm.connectionId);
        void window.mqx.cancelConnecting(d.qm.connectionId);
      },
    };
  };

  return (
    <div className="shell">
      <nav className="doc-tabs" role="tablist" aria-label="Open documents" onDragOver={dragOver} onDragLeave={dragLeave} onDrop={drop}>
        <button role="tab" aria-selected={active === 'start'} onClick={() => setActive('start')} onContextMenu={(e) => openTabMenu(e, undefined)}>
          <Icon name="home" />
          Start
        </button>
        {documents.map((d, index) => (
          <span
            key={d.id}
            className={`doc-tab${d.id === drag?.id ? ' dragged' : ''}${dropMark(index)}`}
            draggable
            onDragStart={(e) => {
              // Its own type, so that no text field takes it.
              e.dataTransfer.setData('application/x-mqx-tab', d.id);
              e.dataTransfer.effectAllowed = 'move';
              setDrag({ id: d.id });
            }}
            onDragEnd={() => setDrag(undefined)}
            onContextMenu={(e) => openTabMenu(e, d)}
            onAuxClick={(e) => {
              if (e.button === 1) askToClose([d]);
            }}
          >
            <button role="tab" aria-selected={active === d.id} aria-busy={longWork.tabs.has(d.id)} onClick={() => setActive(d.id)}>
              <Icon name={longWork.tabs.has(d.id) ? 'working' : DOCUMENT_ICONS[d.kind]} />
              {d.title}
              {lost.has(connectionOf(d) ?? '') ? ' (disconnected)' : ''}
              {d.kind === 'parserEditor' && d.changed ? ' *' : ''}
            </button>
            <button className="close" aria-label={`Close ${d.title}`} onClick={() => askToClose([d])}>
              ×
            </button>
          </span>
        ))}
      </nav>

      <main className="content">
        {/* Documents stay mounted while hidden, so each keeps its lists, filters and sorting. Their order here does not
            follow the tabs: moving them in the page would lose their scroll position. */}
        {documents.toSorted((a, b) => (a.id < b.id ? -1 : 1)).map((d) => {
          if (d.kind === 'parserEditor') return <ParserEditor key={d.id} visible={d === shown} onState={(state) => editorChanged(d.id, state)} />;
          const common = { lost: lostConnection(d), visible: d === shown, settings };
          return (
            <TabId key={d.id} value={d.id}>
              {d.kind === 'messages' ? (
                <MessageListView qm={d.qm} queue={d.queue} {...common} />
              ) : (
                <QueueManagerView doc={d.qm} onBrowse={(queue) => browse(d.qm, queue)} blocked={settingsOpen} {...common} />
              )}
            </TabId>
          );
        })}
        {/* Mounted while hidden too: it keeps what was typed, and hears how connecting ends. */}
        <div hidden={shown !== undefined}>
          {notice && (
            <div className="banner warn" role="alert">
              {notice}
            </div>
          )}
          <Lock on={connecting}>
            {state.v1Found && !imported && <V1Offer onImport={() => void importV1(false)} />}
            {imported && <V1Result outcome={imported} onClose={() => setImported(undefined)} />}
          </Lock>
          <StartPage
            savedPasswords={state.savedPasswords}
            cannotSavePasswords={state.cannotSavePasswords}
            status={status}
            settings={settings}
            recentConnections={recentConnections}
            start={formStart}
            connecting={connecting}
            onConnecting={setConnecting}
            onChooseRecent={(recent) => showForm({ recent })}
            onConnect={connectFromForm}
            onCancel={cancelConnecting}
          />
        </div>
      </main>

      {/* A document has its own status bar in this place. */}
      {(!shown || shown.kind === 'parserEditor') && <AppFooter status={status} />}
      {newVersion !== undefined && newVersion !== closedVersion && <NewVersionLine version={newVersion} installed={status.version} onClose={() => setClosedVersion(newVersion)} />}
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
      {tabMenu && (
        <Menu
          label="Tab"
          at={tabMenu.at}
          onClose={() => setTabMenu(undefined)}
          items={[
            { label: 'Move Left', disabled: menuIndex < 1, onSelect: () => tabMenu.doc && move(tabMenu.doc.id, menuIndex - 1) },
            { label: 'Move Right', disabled: menuIndex === -1 || menuIndex === documents.length - 1, onSelect: () => tabMenu.doc && move(tabMenu.doc.id, menuIndex + 2) },
            { label: 'Close', separated: true, disabled: !tabMenu.doc, onSelect: () => tabMenu.doc && askToClose([tabMenu.doc]) },
            { label: 'Close All', disabled: documents.length === 0, onSelect: () => askToClose(documents) },
            {
              label: 'Close All But This',
              disabled: documents.every((d) => d === tabMenu.doc),
              onSelect: () => askToClose(documents.filter((d) => d !== tabMenu.doc), tabMenu.doc?.id ?? 'start'),
            },
          ]}
        />
      )}
      {closing && (
        <Dialog
          title={closing.all.length === 1 ? `Close ${closing.all[0]?.title}` : `Close ${closing.all.length} tabs`}
          onClose={() => setClosing(undefined)}
          onSubmit={() => {
            close(closing.all, closing.next);
            setClosing(undefined);
          }}
        >
          {closing.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
          <div className="dialog-buttons">
            <button type="button" autoFocus onClick={() => setClosing(undefined)}>
              Keep open
            </button>
            <button type="submit" className="danger">
              Close anyway
            </button>
          </div>
        </Dialog>
      )}
      {asking && (
        <ReconnectDialog
          doc={asking.doc}
          question={asking.question}
          onSubmit={(typed) => {
            setAsking(undefined);
            void reconnect(asking.doc, typed);
          }}
          onClose={() => setAsking(undefined)}
        />
      )}
      {settingsOpen && <SettingsDialog settings={settings} installed={status.version} onClose={() => setSettingsOpen(false)} />}
      {updatesOpen && <UpdateDialog installed={status.version} prereleases={wantsPrereleases(settings, status.version)} onClose={() => setUpdatesOpen(false)} />}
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

function AppFooter({ status }: { status: AppStatus }) {
  const client = status.remoteClient;
  return (
    <footer className="statusbar">
      <span>{`v${status.version} · ${status.platform}`}</span>
      {client ? (
        <span className="ok" title={client.root}>{`IBM MQ client: ${client.source}${client.version ? ` ${client.version}` : ''}`}</span>
      ) : (
        <span className="warn">IBM MQ client not found</span>
      )}
    </footer>
  );
}
