/** Status bar at the bottom of the window, with the sections and order of v1 (EXP-006, MSG-003). */
import type { ReactNode } from 'react';
import { FooterProgress, type ProgressInfo } from './progress.tsx';

const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

export function StatusBar(props: {
  busy: boolean;
  selected: number;
  total: number;
  /** Set while the list is a part of what is loaded. */
  loaded?: number | undefined;
  /** Sections about the document itself. */
  children?: ReactNode;
  updatedAt: Date | undefined;
  connection: string;
  progress: ProgressInfo | undefined;
  /** Shown in the place of the progress bar when there is none. */
  idle?: ReactNode;
}) {
  return (
    <div className="list-status" role="status" aria-busy={props.busy}>
      <span className="count">
        {props.selected} of {props.total} selected{props.loaded !== undefined && ` (from ${props.loaded})`}
      </span>
      {props.children}
      <span className="updated">Last update: {props.updatedAt ? clock.format(props.updatedAt) : '--:--:--'}</span>
      <span className="connection" title={props.connection}>
        {props.connection}
      </span>
      {props.progress ? <FooterProgress info={props.progress} /> : <span className="footer-progress">{props.idle}</span>}
    </div>
  );
}
