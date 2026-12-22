import { useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { formatMqError, isSystemObjectName, sortRows } from '@mqx/mq-core';
import type { ObjectKind, ObjectRows, Settings } from '../shared/types.ts';
import { ErrorText } from './common.tsx';
import { Countdown } from './Countdown.tsx';
import { DataGrid, type Column, type Sort } from './DataGrid.tsx';
import { isDialogOpen } from './form.tsx';
import { ObjectList } from './object-list.ts';
import { useSelection } from './selection.ts';

/** What every tab's filter has in common (EXP-007). */
export interface BaseCriteria {
  nameContains: string;
  includeSystem: boolean;
}

/** What a tab gets from its document. */
export interface TabProps {
  connectionId: string;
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
  /** Buttons that act on the selected rows. */
  actions?: (selected: ObjectRows[K][], refresh: (names: string[]) => void) => ReactNode;
  /** Double click on a row. */
  onOpen?: (row: ObjectRows[K]) => void;
  filters: (criteria: C, change: (patch: Partial<C>) => void) => ReactNode;
}) {
  const { connectionId, kind, columns, matches, visible, lost } = props;
  const [list] = useState(() => new ObjectList(window.mqx, connectionId, kind));
  const state = useSyncExternalStore(list.subscribe, list.getState);
  const [criteria, setCriteria] = useState(props.initialCriteria);
  const [sort, setSort] = useState<Sort>({ key: 'name', direction: 'asc' });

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
  const { selected, toggle, selectAll, invert } = useSelection(names);

  const busy = state.loadingNames || state.progress !== undefined;
  const refresh = () => {
    if (!busy && !lost && !props.blocked) void list.refresh(names);
  };

  // UI-024: F5 refreshes the visible tab.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== 'F5' || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    if (!isDialogOpen()) refresh();
  });
  useEffect(() => {
    if (!visible) return;
    const listener = (e: KeyboardEvent) => onKey(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [visible]);

  const change = (patch: Partial<C>) => setCriteria((c) => ({ ...c, ...patch }));
  const hasSystem = state.rows.some((r) => isSystemObjectName(r.name));

  return (
    <div className="object-tab" hidden={!visible}>
      <div className="toolbar">
        <button onClick={() => void list.reload()} disabled={busy || lost} title="Read the list again, to find new and deleted objects">
          Reload
        </button>
        <button onClick={refresh} disabled={busy || lost || shown.length === 0} title="Read the details of the objects shown (F5)">
          Refresh
        </button>
        {props.actions?.(
          shown.filter((r) => selected.has(r.name)),
          (changed) => void (busy ? list.reload() : list.refresh(changed)), // never leave a running read unfinished
        )}
        <input
          type="search"
          aria-label="Name contains"
          placeholder="Name contains…"
          value={criteria.nameContains}
          onChange={(e) => change({ nameContains: e.target.value } as Partial<C>)}
        />
        {props.filters(criteria, change)}
        {hasSystem && (
          <Check label="System objects" checked={criteria.includeSystem} onChange={(includeSystem) => change({ includeSystem } as Partial<C>)} />
        )}
      </div>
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
        rowKey={(r) => r.name}
        rowLabel={(r) => r.name}
        {...(props.onOpen ? { onOpen: props.onOpen } : {})}
        rowClass={(r) => (r.deleted ? 'deleted' : '')}
        rowTitle={(r) => (r.deleted ? 'This object no longer exists' : r.error && formatMqError(r.error))}
        empty={state.loadingNames ? 'Loading…' : state.rows.length === 0 ? 'Nothing to show' : 'No object matches the filters'}
      />
      <div className="list-status" role="status">
        <span>
          {shown.length} of {state.rows.length} shown
        </span>
        <span>
          {selected.size} selected{' '}
          <button className="link" disabled={shown.length === 0} onClick={invert}>
            Invert
          </button>
        </span>
        {state.progress && (
          <span>
            Reading details {state.progress.done} / {state.progress.total}
          </span>
        )}
        {!busy && state.updatedAt && <span>Updated {state.updatedAt.toLocaleTimeString()}</span>}
        <span className="auto-refresh">
          {props.autoRefresh && visible && !busy && !lost && !props.blocked && (
            <Countdown key={props.settings.autoRefreshInterval} seconds={props.settings.autoRefreshInterval} onElapsed={refresh} />
          )}
          <Check label="Auto refresh" checked={props.autoRefresh} onChange={props.onAutoRefresh} />
        </span>
      </div>
    </div>
  );
}

export function Choice<T extends string>(props: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void }) {
  return (
    <label className="filter">
      {props.label}
      <select aria-label={props.label} value={props.value} onChange={(e) => props.onChange(e.target.value as T)}>
        {props.options.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Check(props: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="filter">
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
      {props.label}
    </label>
  );
}
