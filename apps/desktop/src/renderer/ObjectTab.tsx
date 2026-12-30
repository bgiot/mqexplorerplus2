import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { formatMqError, isSystemObjectName, sortRows } from '@mqx/mq-core';
import type { ObjectKind, ObjectRows, QueueManagerDocument, Settings } from '../shared/types.ts';
import { ErrorText } from './common.tsx';
import { Countdown } from './Countdown.tsx';
import { DataGrid, type Column, type Sort } from './DataGrid.tsx';
import { Icon } from './Icon.tsx';
import { JobPanel, jobProgress } from './JobPanel.tsx';
import { Menu, MenuButton, type MenuPosition } from './Menu.tsx';
import type { JobState, ObjectJob } from './object-job.ts';
import { ObjectList } from './object-list.ts';
import { ProgressPopup, type ProgressInfo } from './progress.tsx';
import { menuItems, type RowAction } from './row-actions.ts';
import { useReconnected } from './reconnect.tsx';
import { useSelection } from './selection.ts';
import { SelectionButtons } from './SelectionButtons.tsx';
import { REFRESH_KEYS, RELOAD_KEYS } from './shortcuts.ts';
import { CutSection, StatusBar } from './StatusBar.tsx';
import { useReadAgain } from './use-read-again.ts';

/** What every tab's filter has in common (EXP-007). */
export interface BaseCriteria {
  nameContains: string;
  includeSystem: boolean;
}

/** What a tab gets from its document. */
export interface TabProps {
  connectionId: string;
  /** For the status bar (CON-016). */
  info: QueueManagerDocument['info'];
  visible: boolean;
  lost: boolean;
  blocked: boolean;
  settings: Settings;
  autoRefresh: boolean;
  onAutoRefresh: (on: boolean) => void;
}

/**
 * Common list behaviour of the three explorer tabs (spec 04 §1). A tab stays mounted once visited, hidden
 * while another one shows, so it keeps its rows, filters and sorting.
 */
export function ObjectTab<K extends ObjectKind, C extends BaseCriteria>(props: TabProps & {
  kind: K;
  label: string;
  initialCriteria: C;
  matches: (row: ObjectRows[K], criteria: C) => boolean;
  columns: Column<ObjectRows[K]>[];
  /** What can be done with the selected rows, or with one row through its context menu (EXP-004). */
  actions: (refresh: (names: string[]) => void) => RowAction<ObjectRows[K]>[];
  job: { job: ObjectJob; state: JobState };
  /** The status goes on changing for a moment after an action: read the rows once more. */
  settles?: boolean;
  /** Double click on a row. */
  onOpen?: (row: ObjectRows[K]) => void;
  filters: (criteria: C, change: (patch: Partial<C>) => void) => ReactNode;
}) {
  const { connectionId, kind, columns, matches, visible, lost } = props;
  const acting = props.job.state.running !== undefined;
  const blocked = props.blocked || acting;
  const [list] = useState(() => new ObjectList(window.mqx, connectionId, kind));
  const state = useSyncExternalStore(list.subscribe, list.getState);
  const [criteria, setCriteria] = useState(props.initialCriteria);
  const [sort, setSort] = useState<Sort>({ key: 'name', direction: 'asc' });
  const [current, setCurrent] = useState<string | undefined>();
  const [menu, setMenu] = useState<{ row: ObjectRows[K]; at: MenuPosition } | undefined>();

  useEffect(() => {
    void list.reload();
    return () => list.stop();
  }, [list]);

  const shown = useMemo(() => {
    const column = columns.find((c) => c.key === sort.key);
    const rows = state.rows.filter((r) => matches(r, criteria));
    return column ? sortRows(rows, column.value, sort.direction, (r) => r.name) : rows;
  }, [state.rows, criteria, sort, columns, matches]);

  const names = useMemo(() => shown.map((r) => r.name), [shown]);
  const { selected, toggle, selectAll, select, invert } = useSelection(names);

  const busy = state.loadingNames || state.progress !== undefined;
  const refresh = (automatic = false) => {
    if (!busy && !lost && !blocked) void list.refresh(names, automatic);
  };
  const reload = () => {
    if (!busy && !lost && !blocked) void list.reload();
  };
  const actions = props.actions((changed) => list.afterAction(changed, props.settles));
  const chosen = shown.filter((r) => selected.has(r.name));
  const ready = !lost && !acting;
  const buttons = actions.filter((a) => a.button);
  const others = actions.filter((a) => !a.button);

  useReconnected(lost, () => void list.reload());
  useReadAgain(visible, (what) => (what === 'refresh' ? refresh() : reload()));

  const reading: ProgressInfo | undefined = state.loadingNames ? { title: 'Reading the list…', done: 0 } : state.progress && { title: 'Reading details…', ...state.progress };
  const progress = jobProgress(props.job.state) ?? reading;

  const change = (patch: Partial<C>) => setCriteria((c) => ({ ...c, ...patch }));
  const hasSystem = state.rows.some((r) => isSystemObjectName(r.name));

  return (
    <div className="object-tab" hidden={!visible}>
      <div className="search-panel" role="group" aria-label="Filters">
        <div className="toolbar criteria">
          <label className="filter text-filter">
            Name contains
            <input type="search" value={criteria.nameContains} onChange={(e) => change({ nameContains: e.target.value } as Partial<C>)} />
          </label>
          {props.filters(criteria, change)}
          {hasSystem && (
            <Check label="System objects" checked={criteria.includeSystem} onChange={(includeSystem) => change({ includeSystem } as Partial<C>)} />
          )}
          <button type="button" className="link" onClick={() => setCriteria(props.initialCriteria)} title="Set the filters back to what they were when the list opened">
            Reset filters
          </button>
        </div>
      </div>
      <div className="toolbar" role="group" aria-label="Actions">
        <SelectionButtons selected={selected.size} total={shown.length} onSelectAll={selectAll} onInvert={invert} />
        {buttons.length > 0 && (
          <span className="joined" role="group" aria-label={`Selected ${props.label.toLowerCase()}`}>
            {menuItems(buttons, chosen, ready).map((a) => (
              <button key={a.label} disabled={a.disabled} title={a.title} onClick={a.onSelect}>
                {a.icon && <Icon name={a.icon} />}
                {a.label}
              </button>
            ))}
          </span>
        )}
        {others.length > 0 && <MenuButton label="More" items={menuItems(others, chosen, ready)} disabled={!ready || chosen.length === 0} />}
        <span className="refresh">
          <Check label="Auto refresh" checked={props.autoRefresh} onChange={props.onAutoRefresh} />
          <span className="joined" role="group" aria-label="Read again">
            <button onClick={() => refresh()} disabled={busy || lost || acting || shown.length === 0} title={`Read the details of the objects shown (${REFRESH_KEYS})`}>
              <Icon name="refresh" />
              Refresh
            </button>
            <button onClick={reload} disabled={busy || lost || acting} title={`Read the list again, to find new and deleted objects (${RELOAD_KEYS})`}>
              <Icon name="reload" />
              Reload
            </button>
          </span>
        </span>
      </div>
      <JobPanel {...props.job} />
      {/* Automatic refresh must not come between the user and the list every few seconds. */}
      {reading && !acting && !state.automatic && <ProgressPopup info={reading} onCancel={() => list.cancel()} />}
      <ErrorText error={state.error} />
      <DataGrid
        label={props.label}
        columns={columns}
        rows={shown}
        sort={sort}
        onSort={setSort}
        selected={selected}
        onToggle={toggle}
        onSelectAll={selectAll}
        onSelect={select}
        current={current}
        onCurrent={(r) => setCurrent(r.name)}
        rowKey={(r) => r.name}
        rowLabel={(r) => r.name}
        onMenu={(row, at) => setMenu({ row, at })}
        {...(props.onOpen ? { onOpen: props.onOpen } : {})}
        progress={progress}
        automatic={state.automatic && !acting}
        rowClass={(r) => (r.deleted ? 'deleted' : '')}
        rowTitle={(r) => (r.deleted ? 'This object no longer exists' : r.error && formatMqError(r.error))}
        empty={state.loadingNames ? 'Loading…' : state.rows.length === 0 ? 'Nothing to show' : 'No object matches the filters'}
      />
      {menu && <Menu label={`Actions for ${menu.row.name}`} items={menuItems(actions, [menu.row], ready)} at={menu.at} onClose={() => setMenu(undefined)} />}
      <StatusBar
        busy={busy || acting || (!state.updatedAt && !state.error && !state.cancelled)}
        selected={selected.size}
        total={shown.length}
        updatedAt={state.updatedAt}
        server={
          <>
            <span>CCSID: {props.info.ccsid ?? 'unknown'}</span>
            <CutSection className="command-queue" title="Command queue">
              {props.info.commandInputQueue}
            </CutSection>
          </>
        }
        connection={props.info.connectionInfo}
        note={
          props.autoRefresh && visible && !lost && !blocked ? (
            busy ? (
              'Refreshing…'
            ) : (
              <Countdown key={props.settings.autoRefreshInterval} seconds={props.settings.autoRefreshInterval} onElapsed={() => refresh(true)} />
            )
          ) : state.cancelled ? (
            'Cancelled'
          ) : null
        }
      />
    </div>
  );
}

/** With `hideLabel` the label is only a tooltip. */
export function Choice<T extends string>(props: { label: string; hideLabel?: boolean; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void }) {
  return (
    <label className="filter">
      {!props.hideLabel && props.label}
      <select aria-label={props.label} title={props.hideLabel ? props.label : undefined} value={props.value} onChange={(e) => props.onChange(e.target.value as T)}>
        {props.options.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Check(props: { label: string; title?: string; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="filter check" title={props.title}>
      <input type="checkbox" checked={props.checked} disabled={props.disabled} onChange={(e) => props.onChange(e.target.checked)} />
      {props.label}
    </label>
  );
}
