import { decodeForDisplay } from '@mqx/codepages';
import { useLayoutEffect, useRef, useState } from 'react';

const ROW = 18;
const BYTES = 16;
/** Browsers limit the height of an element; this keeps well below it. */
const MAX_ROWS = 1_000_000;

/** MSG-031: offset, 16 bytes and their characters per row. Draws only the rows in view. */
export function HexView({ data, displayCcsid }: { data: Uint8Array; displayCcsid: number }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 300 });
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setView({ top: el.scrollTop, height: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const rows = Math.min(Math.ceil(data.length / BYTES), MAX_ROWS);
  const first = Math.max(0, Math.floor(view.top / ROW) - 5);
  const last = Math.min(rows, Math.ceil((view.top + view.height) / ROW) + 5);
  const lines = [];
  for (let r = first; r < last; r++) {
    const bytes = data.subarray(r * BYTES, (r + 1) * BYTES);
    const hex = Array.from(bytes, (b, i) => (i === 8 ? ' ' : '') + b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
    lines.push(
      <div key={r} className="hex-row" style={{ top: r * ROW, height: ROW }}>
        <span className="muted">{(r * BYTES).toString(16).padStart(8, '0').toUpperCase()}</span>
        <span>{hex.padEnd(BYTES * 3)}</span>
        <span>{decodeForDisplay(bytes, displayCcsid)}</span>
      </div>,
    );
  }
  const shown = rows * BYTES;
  return (
    <>
    {shown < data.length && <p className="muted">Long message: only the first {shown.toLocaleString()} of {data.length.toLocaleString()} bytes are shown here.</p>}
    <div className="hex" ref={scroller} tabIndex={0} onScroll={(e) => setView({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}>
      <div style={{ height: rows * ROW, position: 'relative' }}>{lines}</div>
    </div>
    </>
  );
}
