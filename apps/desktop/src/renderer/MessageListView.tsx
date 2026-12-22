import { decodeForDisplay } from '@mqx/codepages';
import { compileTextCriterion, sortRows, type MessageCriteria, type MessageSummary } from '@mqx/mq-core';
import { useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore, type FormEvent } from 'react';
import { ebcdicCcsid, MAX_BROWSE_LIMIT } from '../shared/settings.ts';
import type { QueueManagerDocument, Settings } from '../shared/types.ts';
import { ErrorText } from './common.tsx';
import { DataGrid, type Column, type Sort } from './DataGrid.tsx';
import { isDialogOpen } from './form.tsx';
import { fromHex } from './hex.ts';
import { DeleteDialog, ExportDialog } from './message-dialogs.tsx';
import { MessageDetails, type Viewer } from './MessageDetails.tsx';
import { MessageList } from './message-list.ts';
import { Choice } from './ObjectTab.tsx';
import { PutDialog } from './PutDialog.tsx';
import { QueuePicker } from './QueuePicker.tsx';
import { useSelection } from './selection.ts';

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

function messageColumns(displayCcsid: number): Column<MessageSummary>[] {
  const textId = (id: string) => (id === NO_ID ? '' : decodeForDisplay(fromHex(id), displayCcsid));
  const idColumns = (key: 'msgId' | 'correlId' | 'groupId', label: string): Column<MessageSummary>[] => [
    { key, label, width: 210, value: (m) => textId(m[key]) },
    { key: `${key}Bytes`, label: `${label} (bytes)`, width: 400, value: (m) => hexId(m[key]) },
  ];
  return [
    { key: 'index', label: '#', width: 60, numeric: true, value: (m) => m.index },
    {
      key: 'putTime',
      label: 'Put timestamp',
      width: 190,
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
  ];
}

/** The index keeps messages with the same ID apart. */
const rowKey = (m: MessageSummary) => `${m.index}/${m.msgId}`;

interface Form {
  limit: string;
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
  try {
    compileTextCriterion(f.text);
  } catch {
    return { problem: 'The text is not a valid regular expression' };
  }
  const from = midnight(f.from);
  const before = midnight(f.to, 1); // the whole "to" day counts (MSG-024)
  if (from !== undefined && before !== undefined && from >= before) return { problem: 'The "from" date is after the "to" date' };
  return {
    limit,
    criteria: {
      ...(f.text ? { text: f.text } : {}),
      ...(f.priority ? { priority: Number(f.priority) } : {}),
      ...(from === undefined ? {} : { from }),
      ...(before === undefined ? {} : { before }),
    },
  };
}

const PRIORITIES: [string, string][] = [['', 'Any'], ...Array.from({ length: 10 }, (_, n): [string, string] => [String(n), String(n)])];

/** Message list document (spec 05). */
export function MessageListView(props: {
  qm: QueueManagerDocument;
  queue: string;
  lost: boolean;
  visible: boolean;
  settings: Settings;
}) {
  const { qm, queue, lost, visible, settings } = props;
  const { connectionId } = qm;
  const [list] = useState(() => new MessageList(window.mqx, connectionId, queue));
  const state = useSyncExternalStore(list.subscribe, list.getState);
  const emptyForm: Form = { limit: String(settings.browseLimit), text: '', priority: '', from: '', to: '' };
  const [form, setForm] = useState(emptyForm);
  /** Text of the last search, highlighted in the raw view. */
  const [searched, setSearched] = useState('');
  const [sort, setSort] = useState<Sort>({ key: 'index', direction: 'asc' });
  const [display, setDisplay] = useState<'cp1252' | 'ebcdic'>('cp1252');
  const [current, setCurrent] = useState<string | undefined>();
  const [viewer, setViewer] = useState<Viewer>('raw');
  const [dialog, setDialog] = useState<'put' | 'delete' | 'forward' | 'export' | undefined>();

  const displayCcsid = display === 'cp1252' ? CP1252 : ebcdicCcsid(settings.ebcdicCodePage);
  const columns = useMemo(() => messageColumns(displayCcsid), [displayCcsid]);
  const rows = useMemo(() => {
    const column = columns.find((c) => c.key === sort.key);
    return column ? sortRows(state.rows, column.value, sort.direction, (m) => m.index) : state.rows;
  }, [state.rows, columns, sort]);
  const keys = useMemo(() => rows.map(rowKey), [rows]);
  const { selected, toggle, selectAll, invert } = useSelection(keys);
  const message = current === undefined ? undefined : rows.find((m) => rowKey(m) === current);

  const start = useEffectEvent(() => void list.search({}, settings.browseLimit));
  useEffect(() => {
    start();
    return () => list.cancel();
  }, [list]);

  const wanted = readForm(form);
  const problem = 'problem' in wanted ? wanted.problem : undefined;
  const busy = state.browsing !== undefined || state.filtering !== undefined;
  const ready = !busy && !lost && problem === undefined;
  const search = (mode: 'top' | 'continue' | 'loaded') => {
    if (!ready || 'problem' in wanted) return;
    setSearched(form.text);
    if (mode === 'top') void list.search(wanted.criteria, wanted.limit);
    else if (mode === 'continue') void list.continue(wanted.criteria, wanted.limit);
    else void list.searchLoaded(wanted.criteria);
  };

  // Q-09: without a selection, all messages in the list are exported.
  const chosen = rows.filter((m) => selected.has(rowKey(m)));
  const canAct = !busy && !lost;
  const closeDialog = (changed: boolean) => {
    setDialog(undefined);
    if (changed) void list.refresh();
  };

  async function forward(destination: string) {
    const result = await window.mqx.forwardMessages(connectionId, queue, chosen.map(({ msgId, correlId }) => ({ msgId, correlId })), destination);
    if (!result.ok) return result.error;
    closeDialog(true);
    return undefined;
  }

  // UI-024: F5 searches from the top.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== 'F5' || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    if (!isDialogOpen()) search('top');
  });
  useEffect(() => {
    if (!visible) return;
    const listener = (e: KeyboardEvent) => onKey(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [visible]);

  const change = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const { queue: info } = state;

  return (
    <section className="messages" hidden={!visible}>
      {lost && (
        <div className="banner warn" role="alert">
          Connection lost. Close this tab and open the queue manager again.
        </div>
      )}
      <form
        className="toolbar"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          search('top');
        }}
      >
        <button type="submit" className="plain" disabled={!ready} title="Read the queue from the first message (F5)">
          Search from top
        </button>
        <button type="button" onClick={() => search('continue')} disabled={!ready || state.ended === undefined} title="Read on after the last message read">
          Continue
        </button>
        <button type="button" onClick={() => search('loaded')} disabled={!ready || (rows.length === 0 && state.loaded === undefined)} title="Search only the messages already loaded, without browsing the queue again">
          Search loaded
        </button>
        {busy && (
          <button type="button" onClick={() => list.cancel()}>
            Cancel
          </button>
        )}
        <label className="filter">
          Limit
          <input className="limit" inputMode="numeric" value={form.limit} onChange={(e) => change({ limit: e.target.value.trim() })} />
        </label>
        <input
          type="search"
          aria-label="Text"
          placeholder="Text (regular expression)…"
          title="Messages without text are always listed"
          value={form.text}
          onChange={(e) => change({ text: e.target.value })}
        />
        <Choice label="Priority" value={form.priority} options={PRIORITIES} onChange={(priority) => change({ priority })} />
        <label className="filter">
          Put from
          <input type="date" value={form.from} onChange={(e) => change({ from: e.target.value })} />
        </label>
        <label className="filter">
          to
          <input type="date" value={form.to} onChange={(e) => change({ to: e.target.value })} />
        </label>
        <button type="button" className="link" onClick={() => change({ text: '', priority: '', from: '', to: '' })}>
          Clear
        </button>
      </form>
      <div className="toolbar" role="group" aria-label="Actions">
        <button type="button" onClick={() => setDialog('put')} disabled={!canAct}>
          Put message…
        </button>
        <button type="button" onClick={() => setDialog('delete')} disabled={!canAct || chosen.length === 0}>
          Delete…
        </button>
        <button type="button" onClick={() => setDialog('forward')} disabled={!canAct || chosen.length === 0}>
          Forward…
        </button>
        <button type="button" onClick={() => setDialog('export')} disabled={!canAct || rows.length === 0}>
          Export…
        </button>
      </div>
      {problem && <p className="error">{problem}</p>}
      {searched && <p className="muted">Messages without text are listed too, whatever text you search for.</p>}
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
        current={current}
        onCurrent={(m) => setCurrent(rowKey(m))}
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
        />
      )}
      <div className="list-status" role="status">
        {state.browsing !== undefined && <span>Browsing messages… [{state.browsing}]</span>}
        {state.filtering && (
          <span>
            Searching… {state.filtering.done} / {state.filtering.total}
          </span>
        )}
        {state.loaded === undefined ? (
          <span>{rows.length} listed</span>
        ) : (
          <span>
            <span className="flag">
              {rows.length} of {state.loaded} loaded messages
            </span>{' '}
            <button className="link" onClick={() => list.showLoaded()}>
              Show all
            </button>
          </span>
        )}
        <span>
          {selected.size} selected{' '}
          <button className="link" disabled={rows.length === 0} onClick={invert}>
            Invert
          </button>
        </span>
        {state.ended === 'limit' && <span>Stopped at the limit</span>}
        {state.ended === 'cancelled' && <span>Cancelled</span>}
        {info?.depth !== undefined && <span>Queue depth {info.depth}</span>}
        {info?.getInhibited && <span className="flag">Get inhibited</span>}
        {info?.putInhibited && <span className="flag">Put inhibited</span>}
        {!busy && state.updatedAt && <span>Updated {state.updatedAt.toLocaleTimeString()}</span>}
        <span className="auto-refresh">
          <Choice
            label="Show bytes as"
            value={display}
            options={[
              ['cp1252', 'CP1252'],
              ['ebcdic', `EBCDIC (${settings.ebcdicCodePage})`],
            ]}
            onChange={setDisplay}
          />
        </span>
      </div>
      {dialog === 'put' && <PutDialog connectionId={connectionId} queue={queue} defaultCcsid={qm.info.ccsid} settings={settings} onClose={closeDialog} />}
      {dialog === 'delete' && <DeleteDialog connectionId={connectionId} queue={queue} messages={chosen} onClose={closeDialog} />}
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
      {dialog === 'forward' && (
        <QueuePicker
          title="Forward messages"
          text={`${chosen.length} message(s) will be moved from ${queue} to another queue: all of them, or none if there is a problem.`}
          submit="Forward"
          busyText="Forwarding…"
          connectionId={connectionId}
          exclude={queue}
          onChoose={forward}
          onClose={() => closeDialog(false)}
        />
      )}
    </section>
  );
}
