import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { SortValue } from '@mqx/mq-core';
import { extendRange, gridAction } from './grid-keys.ts';
import { ProgressLine, type ProgressInfo } from './progress.tsx';

export interface Column<R> {
  key: string;
  label: string;
  /** Minimum width in pixels. */
  width: number;
  /** Share of the spare width; a column without it keeps its width. */
  grow?: number;
  numeric?: boolean;
  /** Value to sort by, and to show unless `render` is given. */
  value: (row: R) => SortValue;
  render?: (row: R) => ReactNode;
}

export interface Sort {
  key: string;
  direction: 'asc' | 'desc';
}

const ROW_HEIGHT = 28;
const HEADER_HEIGHT = 30;
const CHECKBOX_WIDTH = 34;
const OVERSCAN = 10;

/** What `render` shows can differ from the value, so the tooltip of a cell that is cut off comes from the page. */
function showCutText({ currentTarget: cell }: PointerEvent<HTMLElement>) {
  if (cell.scrollWidth > cell.clientWidth) cell.title = cell.textContent ?? '';
  else cell.removeAttribute('title');
}

/**
 * Sortable list (UI-050) that renders only the rows in view, so thousands of objects scroll smoothly
 * (NFR-002). Row height is fixed, which makes the visible range simple arithmetic.
 */
export function DataGrid<R>(props: {
  label: string;
  columns: Column<R>[];
  rows: readonly R[];
  /** Unique per row; the selection holds these keys. */
  rowKey: (row: R) => string;
  /** Names the row for screen readers. */
  rowLabel: (row: R) => string;
  sort: Sort;
  onSort: (sort: Sort) => void;
  selected: ReadonlySet<string>;
  onToggle: (key: string) => void;
  onSelectAll: (all: boolean) => void;
  /** Selects some rows and deselects others, by key. */
  onSelect: (select: readonly string[], deselect: readonly string[]) => void;
  /** Key of the highlighted row. A click or the keys of UI-052 move it. */
  current: string | undefined;
  onCurrent: (row: R) => void;
  /** Double click or Enter. */
  onOpen?: (row: R) => void;
  /** Right click, or the menu key. */
  onMenu?: (row: R, at: { x: number; y: number }) => void;
  rowClass?: (row: R) => string;
  rowTitle?: (row: R) => string | undefined;
  empty: string;
  /** What goes on with these rows, and whether the app started it by itself. */
  progress?: ProgressInfo | undefined;
  automatic?: boolean;
}) {
  const { columns, rows, sort } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 600, width: 0 });

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setView({ top: el.scrollTop, height: el.clientHeight, width: el.clientWidth }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const last = Math.min(rows.length, Math.ceil((view.top + view.height) / ROW_HEIGHT) + OVERSCAN);
  // The list can get shorter than the scroll position (filtering): never start past the end.
  const first = Math.max(0, Math.min(Math.floor(view.top / ROW_HEIGHT), last) - OVERSCAN);
  // Every row is its own CSS grid, so widths must not depend on content, or columns would not line up.
  const template: CSSProperties = {
    gridTemplateColumns: [`${CHECKBOX_WIDTH}px`, ...columns.map((c) => (c.grow ? `minmax(${c.width}px, ${c.grow}fr)` : `${c.width}px`))].join(' '),
    minWidth: columns.reduce((sum, c) => sum + c.width, CHECKBOX_WIDTH),
  };

  const allSelected = rows.length > 0 && props.selected.size === rows.length;

  /** Where the range of Shift with a movement key starts. */
  const anchor = useRef<string | undefined>(undefined);

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    const el = scroller.current;
    if (!el) return;
    const from = props.current === undefined ? -1 : rows.findIndex((r) => props.rowKey(r) === props.current);
    const page = Math.max(1, Math.floor((el.clientHeight - HEADER_HEIGHT) / ROW_HEIGHT) - 1);
    const action = gridAction(e, from, rows.length, page);
    if (!action) return;
    // Checkboxes and column headers have their own use for these.
    if ((action.type === 'toggle' || action.type === 'open') && e.target !== el) return;
    e.preventDefault();
    const row = rows[action.type === 'move' ? action.to : from];
    if (action.type === 'selectAll') props.onSelectAll(true);
    else if (!row) return;
    else if (action.type === 'toggle') props.onToggle(props.rowKey(row));
    else if (action.type === 'open') {
      if (!e.repeat) props.onOpen?.(row);
    } else {
      if (action.extend) {
        const known = rows.findIndex((r) => props.rowKey(r) === anchor.current);
        const start = known !== -1 ? known : from !== -1 ? from : action.to;
        const keyAt = (index: number) => rows.slice(index, index + 1).map(props.rowKey);
        anchor.current = keyAt(start)[0];
        const { select, deselect } = extendRange(start, from === -1 ? start : from, action.to);
        props.onSelect(select.flatMap(keyAt), deselect.flatMap(keyAt));
      } else {
        anchor.current = undefined;
      }
      // A checkbox with the focus can scroll out of view and disappear, and the focus with it.
      el.focus({ preventScroll: true });
      props.onCurrent(row);
      const top = action.to * ROW_HEIGHT;
      const room = el.clientHeight - HEADER_HEIGHT - ROW_HEIGHT;
      if (top < el.scrollTop) el.scrollTop = top;
      else if (top > el.scrollTop + room) el.scrollTop = top - room;
    }
  }

  return (
    <div className="grid-frame">
    <div
      className="grid"
      role="table"
      aria-label={props.label}
      aria-rowcount={rows.length + 1}
      ref={scroller}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onScroll={(e) => setView({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight, width: e.currentTarget.clientWidth })}
    >
      <div className="grid-row grid-header" role="row" aria-rowindex={1} style={template}>
        <div role="columnheader">
          <input
            type="checkbox"
            aria-label="Select all shown"
            checked={allSelected}
            ref={(el) => {
              if (el) el.indeterminate = props.selected.size > 0 && !allSelected;
            }}
            onChange={() => props.onSelectAll(!allSelected)}
          />
        </div>
        {columns.map((c) => {
          const active = sort.key === c.key;
          return (
              <div
                key={c.key}
                role="columnheader"
                className={c.numeric ? 'numeric' : undefined}
                aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
              >
                <button onClick={() => props.onSort({ key: c.key, direction: active && sort.direction === 'asc' ? 'desc' : 'asc' })}>
                  {c.label}
                  <span aria-hidden="true">{active ? (sort.direction === 'asc' ? ' ▲' : ' ▼') : ''}</span>
                </button>
              </div>
          );
        })}
      </div>
      {rows.length === 0 && <p className="muted grid-empty">{props.empty}</p>}
      <div role="rowgroup" className="grid-body" style={{ height: rows.length * ROW_HEIGHT }}>
        {rows.slice(first, last).map((row, i) => {
          const title = props.rowTitle?.(row);
          const key = props.rowKey(row);
          const isCurrent = props.current !== undefined && key === props.current;
          return (
          <div
            key={key}
            role="row"
            aria-rowindex={first + i + 2}
            aria-current={isCurrent || undefined}
            className={`grid-row ${props.rowClass?.(row) ?? ''}`}
            onClick={() => {
              anchor.current = undefined;
              props.onCurrent(row);
            }}
            onDoubleClick={() => props.onOpen?.(row)}
            onContextMenu={(e) => {
              if (!props.onMenu) return;
              e.preventDefault();
              props.onMenu(row, { x: e.clientX, y: e.clientY });
            }}
            title={title}
            style={{ ...template, top: (first + i) * ROW_HEIGHT, height: ROW_HEIGHT }}
          >
            <div role="cell">
              <input type="checkbox" aria-label={`Select ${props.rowLabel(row)}`} checked={props.selected.has(key)} onChange={() => props.onToggle(key)} />
            </div>
            {columns.map((c) => (
              // Long names are cut off: show them in full on hover, unless the row has something to say.
              <div
                key={c.key}
                role="cell"
                className={c.numeric ? 'numeric' : undefined}
                title={title || c.render ? undefined : c.value(row)?.toString()}
                onPointerEnter={title || !c.render ? undefined : showCutText}
              >
                {c.render ? c.render(row) : c.value(row)}
              </div>
            ))}
          </div>
          );
        })}
      </div>
    </div>
    <ProgressLine info={props.progress} automatic={props.automatic} width={view.width} />
    </div>
  );
}
