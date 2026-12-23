/** Progress (UI-030): a thin line under the headers of the list at once, and a pop-up with the details when it takes long. */
import { useEffect, useId, useRef, useState } from 'react';
import { useReportWork } from './tab-work.ts';

const POPUP_DELAY_MS = 1000;
/** Quick work still shows for this long, so it can be seen. */
const MIN_SHOWN_MS = 500;

export interface ProgressInfo {
  title: string;
  done: number;
  /** Undefined when it is not known how much there is to do. */
  total?: number | undefined;
  detail?: string | undefined;
}

/** The progress to show: it stays, as finished, until it has been there for a moment. The work itself does not wait. */
export function useVisibleProgress(info: ProgressInfo | undefined): ProgressInfo | undefined {
  const [last, setLast] = useState<ProgressInfo | undefined>();
  if (info && info !== last) setLast(info);
  const since = useRef<number | undefined>(undefined);
  const working = info !== undefined;
  useEffect(() => {
    if (working) {
      since.current ??= performance.now();
      return;
    }
    if (since.current === undefined) return;
    const timer = setTimeout(
      () => {
        since.current = undefined;
        setLast(undefined);
      },
      since.current + MIN_SHOWN_MS - performance.now(),
    );
    return () => clearTimeout(timer);
  }, [working]);
  return info ?? (last && { ...last, done: last.total ?? last.done });
}

function Bar({ title, done, total }: ProgressInfo) {
  return total === undefined ? <progress aria-label={title} /> : <progress aria-label={title} max={Math.max(total, 1)} value={Math.min(done, total)} />;
}

/** Lies over the border of the header, so nothing moves. With `automatic` the user did not start it: no busy cursor. */
export function ProgressLine(props: { info: ProgressInfo | undefined; automatic?: boolean | undefined; width: number }) {
  const info = useVisibleProgress(props.info);
  useReportWork(props.automatic ? undefined : props.info);
  if (!info) return null;
  return (
    <div className={props.automatic ? 'grid-line' : 'grid-line working'} style={{ width: props.width }}>
      <Bar {...info} />
    </div>
  );
}

/** Covers the document it is in, not the rest of the app. Mount it when the work starts. */
export function ProgressPopup({ info, onCancel }: { info: ProgressInfo; onCancel: () => void }) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), POPUP_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!shown) return null;
  const { title, done, total, detail } = info;
  return (
    <div className="progress-cover">
      <div className="progress-popup" role="group" aria-labelledby={id}>
        <strong id={id}>{title}</strong>
        <Bar {...info} />
        <div className="progress-foot">
          <span>
            {total === undefined ? detail === undefined && done > 0 && done : `${done} / ${total}`}
            {detail !== undefined && (total === undefined ? detail : ` · ${detail}`)}
          </span>
          <button
            type="button"
            className="plain"
            disabled={cancelling}
            onClick={() => {
              setCancelling(true);
              onCancel();
            }}
          >
            {cancelling ? 'Cancelling…' : 'Cancel'}
          </button>
        </div>
      </div>
    </div>
  );
}
