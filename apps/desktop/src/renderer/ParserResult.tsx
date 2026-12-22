import type { ParseResult, Problem, ResultNode } from '@mqx/parser';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';

const ROW = 24;
/** Browsers limit the height of an element; this keeps well below it. */
const MAX_ROWS = 500_000;
/** The rest of a long text is not drawn. */
const MAX_VALUE = 1000;
const MAX_UNPARSED = 20_000;

interface Row {
  node: ResultNode;
  depth: number;
  open: boolean;
}

/** Tabs, line breaks and NULs count as characters, so they must be visible: as ␉, ␊, ␀ and so on. */
const visible = (text: string, max: number): string =>
  text.slice(0, max).replaceAll(/\p{Cc}/gu, (c) => (c < ' ' ? String.fromCharCode(0x2400 + c.charCodeAt(0)) : '\u2421')) + (text.length > max ? '…' : '');

function rowsOf(nodes: readonly ResultNode[], closed: ReadonlySet<ResultNode>): Row[] {
  const rows: Row[] = [];
  const add = (list: readonly ResultNode[], depth: number): void => {
    for (const node of list) {
      if (rows.length >= MAX_ROWS) return;
      const open = !closed.has(node);
      rows.push({ node, depth, open });
      if (open) add(node.children, depth + 1);
    }
  };
  add(nodes, 0);
  return rows;
}

/** PRS-021: the parsed message as a tree-table. Draws only the rows in view. */
export function ParserResult({ result }: { result: ParseResult }) {
  const [closed, setClosed] = useState<ReadonlySet<ResultNode>>(new Set());
  const rows = useMemo(() => rowsOf(result.nodes, closed), [result, closed]);
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 300 });
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setView({ top: el.scrollTop, height: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const toggle = (node: ResultNode) =>
    setClosed((old) => {
      const next = new Set(old);
      if (!next.delete(node)) next.add(node);
      return next;
    });
  const first = Math.max(0, Math.floor(view.top / ROW) - 5);
  const last = Math.min(rows.length, Math.ceil((view.top + view.height) / ROW) + 5);
  const { error, unparsed } = result;

  return (
    <div className="parser-result">
      {error !== undefined && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {/* The header row and the rows scroll together, like in the lists. */}
      <div
        className="grid parser-grid"
        role="treegrid"
        aria-label="Parsing result"
        aria-rowcount={rows.length + 1}
        tabIndex={0}
        ref={scroller}
        onScroll={(e) => setView({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}
      >
        <div className="grid-row grid-header" role="row" aria-rowindex={1}>
          {['Label', 'ID', 'Value', 'Position', 'Length'].map((name) => (
            <div key={name} role="columnheader" className={name === 'Position' || name === 'Length' ? 'numeric' : ''}>
              {name}
            </div>
          ))}
        </div>
        <div className="grid-body" style={{ height: rows.length * ROW }}>
          {rows.slice(first, last).map(({ node, depth, open }, i) => {
            const value = visible(node.value ?? '', MAX_VALUE);
            const group = node.children.length > 0;
            return (
              <div
                key={first + i}
                className={`grid-row${node.error === undefined ? '' : ' parser-error'}`}
                role="row"
                aria-level={depth + 1}
                aria-rowindex={first + i + 2}
                aria-expanded={group ? open : undefined}
                style={{ top: (first + i) * ROW, height: ROW }}
                title={node.error}
              >
                <div role="gridcell" style={{ paddingLeft: 8 + Math.min(depth, 40) * 16 }} title={node.label}>
                  {group ? (
                    <button className="expander" aria-label={`${open ? 'Close' : 'Open'} ${node.label}`} onClick={() => toggle(node)}>
                      {open ? '▾' : '▸'}
                    </button>
                  ) : (
                    <span className="expander" />
                  )}
                  {node.label}
                </div>
                <div role="gridcell">{node.id}</div>
                <div role="gridcell" className={`value${node.kind === 'field' || node.kind === 'const' ? '' : ' muted'}`} title={value}>
                  {value}
                </div>
                <div role="gridcell" className="numeric muted">
                  {node.start}
                </div>
                <div role="gridcell" className="numeric muted">
                  {node.length}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {unparsed !== undefined && (
        <div className="unparsed" role="group" aria-label="Unparsed data">
          <span>
            Unparsed data ({unparsed.length.toLocaleString()} character{unparsed.length === 1 ? '' : 's'}):
          </span>
          <pre tabIndex={0}>{visible(unparsed, MAX_UNPARSED)}</pre>
        </div>
      )}
    </div>
  );
}

/** What is wrong in a definition. With `onOpen` each problem leads to its place. */
export function Problems({ problems, onOpen }: { problems: readonly Problem[]; onOpen?: (problem: Problem) => void }) {
  if (problems.length === 0) return null;
  return (
    <ul className="problems" aria-label="Problems in the definition">
      {problems.slice(0, 200).map((p, i) => {
        const text = `Line ${p.line}: ${p.message}`;
        return (
          <li key={i} className={p.severity}>
            {onOpen ? (
              <button className="link" onClick={() => onOpen(p)}>
                {text}
              </button>
            ) : (
              text
            )}
          </li>
        );
      })}
    </ul>
  );
}
