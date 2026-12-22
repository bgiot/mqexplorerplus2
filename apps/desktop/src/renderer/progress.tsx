/** Progress as in v1 (UI-030): a small bar in the footer at once, and a pop-up with the details when it takes long. */
import { useEffect, useId, useState } from 'react';

const POPUP_DELAY_MS = 1000;

export interface ProgressInfo {
  title: string;
  done: number;
  /** Undefined when it is not known how much there is to do. */
  total?: number | undefined;
  detail?: string | undefined;
}

function Bar({ done, total }: ProgressInfo) {
  return total === undefined ? <progress /> : <progress max={Math.max(total, 1)} value={Math.min(done, total)} />;
}

export function FooterProgress({ info }: { info: ProgressInfo }) {
  return (
    <span className="footer-progress" title={info.title}>
      <Bar {...info} />
    </span>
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
