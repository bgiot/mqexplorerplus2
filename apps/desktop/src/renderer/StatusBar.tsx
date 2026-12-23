/** Status bar at the bottom of the window, with the sections of v1 (EXP-006, MSG-003). */
import { useState, type ReactNode } from 'react';

const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

/** A section that can be too narrow for its text. Its tooltip says what it is, and the text as well when that is cut off. */
export function CutSection(props: { className: string; title?: string; children: ReactNode }) {
  const [cut, setCut] = useState<string | undefined>();
  const title = [props.title, cut].filter((t) => t !== undefined).join(': ');
  return (
    <span className={props.className} title={title || undefined} onPointerEnter={({ currentTarget: el }) => setCut(el.scrollWidth > el.clientWidth ? (el.textContent ?? undefined) : undefined)}>
      {props.children}
    </span>
  );
}

export function StatusBar(props: {
  busy: boolean;
  selected: number;
  total: number;
  /** Set while the list is a part of what is loaded. */
  loaded?: number | undefined;
  /** Sections about the document itself. */
  children?: ReactNode;
  updatedAt: Date | undefined;
  /** Sections about the queue manager. */
  server?: ReactNode;
  connection: string;
  /** A short text at the end. */
  note?: ReactNode;
}) {
  return (
    <div className="list-status" role="status" aria-busy={props.busy}>
      {/* First, and of a fixed width: at the same place in every tab. */}
      <span className="updated">Last update: {props.updatedAt ? clock.format(props.updatedAt) : '--:--:--'}</span>
      <span className="count">
        {props.selected} of {props.total} selected{props.loaded !== undefined && ` (from ${props.loaded})`}
      </span>
      {props.children}
      {props.server}
      {/* The note takes its room from the connection alone: the sections before it never move. */}
      <div className="rest" data-connection={props.connection}>
        <div>
          <CutSection className="connection" title="Connection">
            {props.connection}
          </CutSection>
          <CutSection className="note">{props.note}</CutSection>
        </div>
      </div>
    </div>
  );
}
