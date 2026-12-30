import { compileTextCriterion, keyOf, readHexCriterion, sortRows, type HexCriterion, type MessageCriteria, type MessageKey, type MessageSummary, type MqError, type UnloadFilter } from '@mqx/mq-core';
import { useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore, type FormEvent } from 'react';
import { ebcdicCcsid, MAX_BROWSE_LIMIT } from '../shared/settings.ts';
import type { DumpFile, LoadOptions, QueueManagerDocument, Result, Settings, UnloadOptions } from '../shared/types.ts';
import { ColumnsDialog } from './ColumnsDialog.tsx';
import { ErrorText } from './common.tsx';
import { QUEUE_TYPES } from './explorer-tabs.tsx';
import { checkDump, loadEnd, runDump, unloadEnd } from './dump.ts';
import { CreateDumpDialog, LoadDumpDialog } from './dump-dialogs.tsx';
import { DataGrid, type Column, type Sort } from './DataGrid.tsx';
import { idText } from './hex.ts';
import { Icon } from './Icon.tsx';
import { JobPanel, jobProgress, useObjectJob } from './JobPanel.tsx';
import { MenuButton } from './Menu.tsx';
import { useQueueActions } from './object-actions.tsx';
import { menuItems } from './row-actions.ts';
import { DeleteDialog, ExportDialog, ForwardDialog } from './message-dialogs.tsx';
import { MessageDetails, type Viewer } from './MessageDetails.tsx';
import { MessageList } from './message-list.ts';
import { Choice } from './ObjectTab.tsx';
import { ProgressPopup, type ProgressInfo } from './progress.tsx';
import { useQueueParser } from './ParserTab.tsx';
import { PutDialog } from './PutDialog.tsx';
import { LostBanner, useReconnected, type LostConnection } from './reconnect.tsx';
import { useSelection } from './selection.ts';
import { SelectionButtons } from './SelectionButtons.tsx';
import { REFRESH_KEYS } from './shortcuts.ts';
import { StatusBar } from './StatusBar.tsx';
import { useReadAgain } from './use-read-again.ts';

const CP1252 = 1252;
const timestamp = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  fractionalSecondDigits: 2,
});

const NO_ID = '0'.repeat(48);
const hexId = (id: string) => (id === NO_ID ? '' : id.toUpperCase());

const MESSAGE_TYPES = new Map([
  [1, 'Request'],
  [2, 'Reply'],
  [4, 'Report'],
  [8, 'Datagram'],
]);
const EXPIRES_NEVER = Number.MAX_SAFE_INTEGER;

/** All columns there are; the settings say which ones show (MSG-011). */
function messageColumns(displayCcsid: number): Column<MessageSummary>[] {
  const idColumns = (key: 'msgId' | 'correlId' | 'groupId', label: string): Column<MessageSummary>[] => [
    { key, label, width: 210, value: (m) => idText(m[key], displayCcsid) },
    { key: `${key}Bytes`, label: `${label} (bytes)`, width: 400, value: (m) => hexId(m[key]) },
  ];
  return [
    { key: 'index', label: '#', width: 60, numeric: true, value: (m) => m.index },
    {
      key: 'putTime',
      label: 'Put timestamp',
      width: 205,
      value: (m) => m.putTime,
      render: (m) => (m.putTime === undefined ? null : timestamp.format(m.putTime)),
    },
    { key: 'length', label: 'Length', width: 90, numeric: true, value: (m) => m.length },
    { key: 'format', label: 'Format', width: 90, value: (m) => m.format },
    { key: 'priority', label: 'Priority', width: 70, numeric: true, value: (m) => m.priority },
    { key: 'preview', label: 'Preview', width: 300, grow: 1, value: (m) => m.preview },
    { key: 'ccsid', label: 'CCSID', width: 70, numeric: true, value: (m) => m.ccsid },
    { key: 'encoding', label: 'Encoding', width: 80, numeric: true, value: (m) => m.encoding },
    ...idColumns('msgId', 'Message ID'),
    ...idColumns('correlId', 'Correlation ID'),
    ...idColumns('groupId', 'Group ID'),
    { key: 'sequence', label: 'Logical seq #', width: 105, numeric: true, value: (m) => m.sequence },
    { key: 'msgType', label: 'Message type', width: 105, value: (m) => (m.msgType === undefined ? undefined : (MESSAGE_TYPES.get(m.msgType) ?? String(m.msgType))) },
    { key: 'persistent', label: 'Persistent', width: 90, value: (m) => (m.persistent === undefined ? undefined : m.persistent ? 'Yes' : 'No') },
    {
      key: 'expiry',
      label: 'Expiry (s)',
      width: 95,
      numeric: true,
      value: (m) => (m.expiry !== undefined && m.expiry < 0 ? EXPIRES_NEVER : m.expiry),
      render: (m) => (m.expiry === undefined ? null : m.expiry < 0 ? 'Never' : m.expiry / 10),
    },
    { key: 'backoutCount', label: 'Backout count', width: 110, numeric: true, value: (m) => m.backoutCount },
    { key: 'replyToQueue', label: 'Reply-to queue', width: 220, value: (m) => m.replyToQueue || undefined },
    { key: 'replyToQueueManager', label: 'Reply-to queue manager', width: 180, value: (m) => m.replyToQueueManager || undefined },
    { key: 'userId', label: 'User ID', width: 110, value: (m) => m.userId || undefined },
    { key: 'putApplName', label: 'Put application', width: 220, value: (m) => m.putApplName || undefined },
    { key: 'putApplType', label: 'Put application type', width: 160, value: (m) => m.putApplType },
    { key: 'feedback', label: 'Feedback', width: 180, value: (m) => m.feedback },
    { key: 'report', label: 'Report', width: 220, value: (m) => m.report },
  ];
}

/** The index keeps messages with the same ID apart. */
const rowKey = (m: MessageSummary) => `${m.index}/${m.msgId}`;

type SearchIn = 'text' | HexCriterion['in'];
const SEARCH_IN: [SearchIn, string][] = [
  ['text', 'Text'],
  ['data', 'Data (hex)'],
  ['msgId', 'Message ID (hex)'],
  ['correlId', 'Correlation ID (hex)'],
  ['groupId', 'Group ID (hex)'],
];

interface Form {
  limit: string;
  /** What `text` is about: a regular expression for the text, else bytes in hexadecimal. */
  searchIn: SearchIn;
  text: string;
  priority: string;
  from: string;
  to: string;
}

/** Local midnight at the start of a `YYYY-MM-DD` day, plus some days. */
function midnight(date: string, plusDays = 0): number | undefined {
  const [y, m, d] = date.split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d + plusDays).getTime() : undefined;
}

/** What to search, or the reason why it cannot be. */
function readForm(f: Form): { criteria: MessageCriteria; limit: number } | { problem: string } {
  const limit = Number(f.limit);
  if (!/^\d+$/u.test(f.limit) || limit < 1 || limit > MAX_BROWSE_LIMIT) return { problem: `Enter a browse limit from 1 to ${MAX_BROWSE_LIMIT}` };
  const digits = f.searchIn === 'text' || f.text.trim() === '' ? undefined : readHexCriterion(f.text);
  if (f.searchIn !== 'text' && f.text.trim() !== '' && digits === undefined) return { problem: 'Enter hexadecimal digits in pairs, such as D4 E2' };
  try {
    if (f.searchIn === 'text') compileTextCriterion(f.text);
  } catch {
    return { problem: 'The text is not a valid regular expression' };
  }
  const from = midnight(f.from);
  const before = midnight(f.to, 1); // the whole "to" day counts (MSG-024)
  if (from !== undefined && before !== undefined && from >= before) return { problem: 'The "from" date is after the "to" date' };
  return {
    limit,
    criteria: {
      ...(f.searchIn === 'text' && f.text ? { text: f.text } : {}),
      ...(f.searchIn !== 'text' && digits ? { hex: { in: f.searchIn, digits } } : {}),
      ...(f.priority ? { priority: Number(f.priority) } : {}),
      ...(from === undefined ? {} : { from }),
      ...(before === undefined ? {} : { before }),
    },
  };
}

const PRIORITIES: [string, string][] = [['', 'Any'], ...Array.from({ length: 10 }, (_, n): [string, string] => [String(n), String(n)])];

/** Get or put status: green when allowed, red when inhibited. */
function Access({ label, inhibited }: { label: string; inhibited: boolean | undefined }) {
  if (inhibited === undefined) return <span>{label}</span>;
  return (
    <span className={inhibited ? 'inhibited' : 'allowed'} title={`${label} ${inhibited ? 'inhibited' : 'allowed'}`}>
      <Icon name={inhibited ? 'lock' : 'unlock'} />
      {label}
    </span>
  );
}

/** Message list document (spec 05). */
export function MessageListView(props: {
  qm: QueueManagerDocument;
  queue: string;
  /** Set while there is no connection. */
  lost: LostConnection | undefined;
  visible: boolean;
  settings: Settings;
}) {
  const { qm, queue, visible, settings } = props;
  const lost = props.lost !== undefined;
  const { connectionId } = qm;
  const [list] = useState(() => new MessageList(window.mqx, connectionId, queue));
  const state = useSyncExternalStore(list.subscribe, list.getState);
  const emptyForm: Form = { limit: String(settings.browseLimit), searchIn: 'text', text: '', priority: '', from: '', to: '' };
  const [form, setForm] = useState(emptyForm);
  /** Text of the last search, highlighted in the raw view. */
  const [searched, setSearched] = useState('');
  const [sort, setSort] = useState<Sort>({ key: 'index', direction: 'asc' });
  const [display, setDisplay] = useState<'cp1252' | 'ebcdic'>('cp1252');
  const [current, setCurrent] = useState<string | undefined>();
  const [viewer, setViewer] = useState<Viewer>('raw');
  const [dialog, setDialog] = useState<'put' | 'delete' | 'forward' | 'export' | 'unload' | 'load' | 'columns' | undefined>();

  const displayCcsid = display === 'cp1252' ? CP1252 : ebcdicCcsid(settings.ebcdicCodePage);
  const allColumns = useMemo(() => messageColumns(displayCcsid), [displayCcsid]);
  const columns = useMemo(() => {
    const shown = new Set(settings.messageColumns);
    return allColumns.filter((c) => c.key === 'index' || shown.has(c.key));
  }, [allColumns, settings.messageColumns]);
  const rows = useMemo(() => {
    const column = columns.find((c) => c.key === sort.key);
    return column ? sortRows(state.rows, column.value, sort.direction, (m) => m.index) : state.rows;
  }, [state.rows, columns, sort]);
  const keys = useMemo(() => rows.map(rowKey), [rows]);
  const { selected, toggle, selectAll, select, invert } = useSelection(keys);
  const message = current === undefined ? undefined : rows.find((m) => rowKey(m) === current);

  const parser = useQueueParser(connectionId, queue, viewer === 'parser' && message !== undefined);

  const start = useEffectEvent(() => void list.search({}, settings.browseLimit));
  useEffect(() => {
    start();
    return () => list.cancel();
  }, [list]);

  const wanted = readForm(form);
  const problem = 'problem' in wanted ? wanted.problem : undefined;
  const job = useObjectJob(lost);
  const queueActions = useQueueActions(connectionId, job.job);
  const busy = state.browsing !== undefined || state.filtering !== undefined || job.state.running !== undefined;
  const reading: ProgressInfo | undefined =
    state.browsing !== undefined
      ? { title: 'Browsing messages…', done: state.browsing, total: state.browseTotal }
      : state.filtering && { title: 'Searching the loaded messages…', ...state.filtering };
  const progress = jobProgress(job.state) ?? reading;
  const ready = !busy && !lost && problem === undefined;
  const search = (mode: 'top' | 'continue' | 'loaded') => {
    if (!ready || 'problem' in wanted) return;
    setSearched(wanted.criteria.text ?? '');
    if (mode === 'top') void list.search(wanted.criteria, wanted.limit);
    else if (mode === 'continue') void list.continue(wanted.criteria, wanted.limit);
    else void list.searchLoaded(wanted.criteria);
  };

  const inQueueOrder = (messages: readonly MessageSummary[]): MessageKey[] => [...messages].sort((a, b) => a.index - b.index).map(keyOf);
  // MSG-045: without a selection, all messages in the list are exported.
  const chosen = rows.filter((m) => selected.has(rowKey(m)));
  const canAct = !busy && !lost;
  const closeDialog = (changed: boolean) => {
    setDialog(undefined);
    if (changed) void list.refresh();
  };

  /** Runs in the document, so the rest of the app stays usable (UI-030). */
  function runOnChosen(title: string, done: string, step: (keys: MessageKey[]) => Promise<Result<number>>) {
    setDialog(undefined);
    const keys = inQueueOrder(chosen);
    void job.job.runChunks(title, queue, keys, step, (n) => `Stopped: ${n} of ${keys.length} messages were ${done}.`).then((ran) => {
      if (ran) void list.refresh();
    });
  }

  const remove = () => runOnChosen('Deleting messages…', 'deleted', (keys) => window.mqx.deleteMessages(connectionId, queue, keys));

  /** The list stays as it is, so the document says that it worked (MSG-041). */
  function copyChosen(destination: string) {
    setDialog(undefined);
    const keys = inQueueOrder(chosen);
    const copied = (n: number) => `${n} of ${keys.length} messages were copied to ${destination}.`;
    void job.job.runChunks('Copying messages…', queue, keys, (chunk) => window.mqx.forwardMessages(connectionId, queue, chunk, destination, true), (n) => `Stopped: ${copied(n)}`, (n) =>
      n === keys.length ? `${n} message${n === 1 ? ' was' : 's were'} copied to ${destination}.` : `${copied(n)} The others are no longer on ${queue}.`,
    );
  }

  async function forward(destination: string, copy: boolean): Promise<MqError | undefined> {
    const found = await window.mqx.describeObjects(connectionId, 'queues', [destination]);
    if (!found.ok) return found.error;
    if (found.value[0]?.deleted) return { message: `Queue ${destination} does not exist`, details: {} };
    if (found.value[0]?.type === 'model') return { message: `${destination} is a model queue, which holds no messages`, details: {} };
    if (copy) copyChosen(destination);
    else runOnChosen('Forwarding messages…', `moved to ${destination}`, (keys) => window.mqx.forwardMessages(connectionId, queue, keys, destination, false));
    return undefined;
  }

  function unload(file: DumpFile, options: UnloadOptions, { onlySelected, filter }: { onlySelected: boolean; filter?: UnloadFilter | undefined }) {
    setDialog(undefined);
    const keys = onlySelected ? inQueueOrder(chosen) : undefined;
    const total = keys?.length ?? (filter ? undefined : state.queue?.depth);
    void job.job
      .runTask('Generating queue dump…', queue, async ({ progress, stopped }) => {
        progress(0, total);
        const r = await runDump(window.mqx, connectionId, { type: 'unload', queue, fileId: file.fileId, keys, filter, options }, (n) => progress(n, total), stopped);
        if (!r.ok) return { error: r.error };
        const end = unloadEnd(file.name, options.remove, r.value);
        const hasFile = end.result !== undefined || (options.remove && r.value.messages > 0);
        return hasFile ? { ...end, fileId: file.fileId } : end;
      })
      .then((ran) => {
        if (ran && options.remove) void list.refresh();
      });
  }

  function load(file: DumpFile, options: LoadOptions) {
    setDialog(undefined);
    void job.job
      .runTask('Checking dump…', queue, async ({ progress, stopped }) => {
        // The file may have changed since it was chosen. As in v1, nothing is loaded from a file with an error.
        const check = await checkDump(window.mqx, connectionId, file, (n) => progress(n), stopped);
        if (!check) return { notice: 'Stopped: no message was loaded.' };
        if (!check.valid) return { error: check.error };
        const { messages: total } = check;
        progress(0, total, 'Loading dump…');
        const r = await runDump(window.mqx, connectionId, { type: 'load', queue, fileId: file.fileId, options }, (n) => progress(n, total, 'Loading dump…'), stopped);
        return r.ok ? loadEnd(total, r.value) : { error: r.error };
      })
      .then((ran) => {
        if (ran) void list.refresh();
      });
  }

  // The messages chosen before may be gone.
  useReconnected(lost, () => {
    selectAll(false);
    void list.refresh();
  });

  // UI-024: refreshing a message list is searching from the top.
  useReadAgain(visible, (what) => what === 'refresh' && search('top'));

  const change = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const { queue: info } = state;

  return (
    <section className="messages" hidden={!visible}>
      {props.lost && <LostBanner name={qm.info.name} lost={props.lost} />}
      <form
        className="search-panel"
        aria-label="Search messages"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          search('top');
        }}
      >
        <div className="toolbar criteria">
          <Choice label="Search in" value={form.searchIn} options={SEARCH_IN} onChange={(searchIn) => change({ searchIn })} />
          <label
            className="filter text-filter"
            title={form.searchIn === 'text' ? 'Text or regular expression to find. Messages without text are always listed' : 'Bytes to find, in hexadecimal. A part is enough'}
          >
            {form.searchIn === 'text' ? 'Text' : 'Bytes'}
            <input type="search" placeholder={form.searchIn === 'text' ? 'Regex…' : 'Such as D4 E2…'} value={form.text} onChange={(e) => change({ text: e.target.value })} />
          </label>
          <Choice label="Priority" value={form.priority} options={PRIORITIES} onChange={(priority) => change({ priority })} />
          <label className="filter">
            Put from
            <input type="date" value={form.from} onChange={(e) => change({ from: e.target.value })} />
          </label>
          <label className="filter">
            Put to
            <input type="date" value={form.to} onChange={(e) => change({ to: e.target.value })} />
          </label>
        </div>
        <div className="toolbar">
          <span className="joined" role="group" aria-label="Search the queue">
            <button type="submit" className="plain" disabled={!ready} title={`Read the queue from the first message (${REFRESH_KEYS})`}>
              <Icon name="search" />
              Search from top
            </button>
            <button type="button" onClick={() => search('continue')} disabled={!ready || state.ended === undefined} title="Read on after the last message read">
              Continue
            </button>
            <input
              className="limit"
              aria-label="Limit"
              title="How many messages Search from top and Continue read at a time"
              inputMode="numeric"
              value={form.limit}
              onChange={(e) => change({ limit: e.target.value.trim() })}
            />
          </span>
          <span className="joined" role="group" aria-label="Search the loaded messages">
            <button type="button" onClick={() => search('loaded')} disabled={!ready || (rows.length === 0 && state.loaded === undefined)} title="Search only the messages already loaded, without browsing the queue again">
              Search loaded
            </button>
            <button type="button" disabled={state.loaded === undefined} onClick={() => list.showLoaded()} title="End the search in the loaded messages: list them all again">
              Show all loaded
            </button>
          </span>
          {searched && <span className="muted">Messages without text are listed too.</span>}
          <button type="button" className="link" title="Empty the search fields. The messages in the list and on the queue stay" onClick={() => change({ searchIn: 'text', text: '', priority: '', from: '', to: '' })}>
            Reset filters
          </button>
        </div>
      </form>
      <div className="toolbar" role="group" aria-label="Actions">
        <SelectionButtons selected={selected.size} total={rows.length} onSelectAll={selectAll} onInvert={invert} />
        <span className="joined" role="group" aria-label="Messages of the queue">
          <button type="button" onClick={() => setDialog('put')} disabled={!canAct} title="Put a message on this queue">
            <Icon name="put" />
            Put…
          </button>
          <button type="button" onClick={() => setDialog('delete')} disabled={!canAct || chosen.length === 0}>
            <Icon name="delete" />
            Delete…
          </button>
          <button type="button" onClick={() => setDialog('forward')} disabled={!canAct || chosen.length === 0}>
            <Icon name="forward" />
            Forward…
          </button>
          <button type="button" onClick={() => setDialog('export')} disabled={!canAct || rows.length === 0}>
            <Icon name="export" />
            Export…
          </button>
          <button type="button" onClick={() => setDialog('unload')} disabled={!canAct} title="Write the selected messages, or the whole queue, to a dump file">
            <Icon name="unload" />
            Unload…
          </button>
          <button type="button" onClick={() => setDialog('load')} disabled={!canAct} title="Put the messages of a dump file on this queue">
            <Icon name="load" />
            Load…
          </button>
        </span>
        <MenuButton
          label="Queue"
          items={menuItems(
            queueActions.actions((handled) => handled.length > 0 && void list.refresh()),
            state.queue ? [state.queue] : [],
            canAct,
          )}
          disabled={!canAct || !state.queue}
        />
        <button type="button" className="columns-button" onClick={() => setDialog('columns')} title="Choose the columns of the list">
          <Icon name="columns" />
          Columns…
        </button>
      </div>
      {problem && <p className="error">{problem}</p>}
      <JobPanel {...job} />
      {reading && <ProgressPopup info={reading} onCancel={() => list.cancel()} />}
      <ErrorText error={state.error} />
      <DataGrid
        label="Messages"
        columns={columns}
        rows={rows}
        rowKey={rowKey}
        rowLabel={(m) => `message ${m.index}`}
        sort={sort}
        onSort={setSort}
        selected={selected}
        onToggle={toggle}
        onSelectAll={selectAll}
        onSelect={select}
        current={current}
        onCurrent={(m) => setCurrent(rowKey(m))}
        progress={progress}
        empty={busy ? 'Browsing messages…' : 'No messages'}
      />
      {message && (
        <MessageDetails
          key={rowKey(message)}
          connectionId={connectionId}
          queue={queue}
          message={message}
          viewer={viewer}
          onViewer={setViewer}
          displayCcsid={displayCcsid}
          find={searched}
          parser={parser}
        />
      )}
      <StatusBar
        busy={busy || (!state.updatedAt && !state.error)}
        selected={selected.size}
        total={rows.length}
        loaded={state.loaded}
        updatedAt={state.updatedAt}
        connection={qm.info.connectionInfo}
        note={state.ended === 'limit' ? 'Stopped at the limit' : state.ended === 'cancelled' ? 'Cancelled' : null}
      >
        <span className="type">Type: {info?.type ? QUEUE_TYPES[info.type] : '?'}</span>
        <span className="depth">Depth: {info?.depth ?? '?'}</span>
        <span className="uncommitted">Uncommitted: {typeof info?.uncommitted === 'number' ? info.uncommitted : '?'}</span>
        <Choice
          label={`Show bytes as CP-1252 or EBCDIC (${settings.ebcdicCodePage})`}
          hideLabel
          value={display}
          options={[
            ['cp1252', 'CP-1252'],
            ['ebcdic', 'EBCDIC'],
          ]}
          onChange={setDisplay}
        />
        <Access label="Get" inhibited={info?.getInhibited} />
        <Access label="Put" inhibited={info?.putInhibited} />
      </StatusBar>
      {queueActions.dialog}
      {dialog === 'columns' && <ColumnsDialog columns={allColumns.filter((c) => c.key !== 'index')} settings={settings} onClose={() => closeDialog(false)} />}
      {dialog === 'put' && <PutDialog connectionId={connectionId} queue={queue} defaultCcsid={qm.info.ccsid} settings={settings} onClose={closeDialog} />}
      {dialog === 'delete' && <DeleteDialog queue={queue} count={chosen.length} onClose={() => closeDialog(false)} onDelete={remove} />}
      {dialog === 'export' && (
        <ExportDialog
          connectionId={connectionId}
          queue={queue}
          title={`${queue}@${qm.info.name}`}
          messages={chosen.length > 0 ? chosen : rows}
          selected={chosen.length > 0}
          onClose={() => closeDialog(false)}
        />
      )}
      {dialog === 'unload' && (
        <CreateDumpDialog
          queueManager={qm.info.name}
          queue={queue}
          depth={info?.depth}
          selected={chosen.length}
          settings={settings}
          onClose={() => closeDialog(false)}
          onCreate={unload}
        />
      )}
      {dialog === 'load' && (
        <LoadDumpDialog connectionId={connectionId} queueManager={qm.info.name} queue={queue} settings={settings} onClose={() => closeDialog(false)} onLoad={load} />
      )}
      {dialog === 'forward' && (
        <ForwardDialog connectionId={connectionId} queue={queue} count={chosen.length} onForward={forward} onClose={() => closeDialog(false)} />
      )}
    </section>
  );
}
