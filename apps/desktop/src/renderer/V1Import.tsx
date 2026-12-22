import { useState } from 'react';
import type { V1Import } from '../shared/types.ts';

/** SET-020: offered once when the settings of v1 are on this computer. */
export function V1Offer({ onImport }: { onImport: () => void }) {
  return (
    <div className="banner info" role="status">
      <span>
        <strong>MQ Explorer Plus 1 was used on this computer.</strong> Its settings and recent connections can be taken over.
      </span>
      <span className="banner-buttons">
        <button onClick={onImport}>Import</button>
        <button className="plain" onClick={() => void window.mqx.declineV1()}>
          No thanks
        </button>
      </span>
    </div>
  );
}

export type ImportOutcome = { done: V1Import } | { error: string };

export function V1Result({ outcome, onClose }: { outcome: ImportOutcome; onClose: () => void }) {
  const [details, setDetails] = useState(false);
  if ('error' in outcome) {
    return (
      <div className="banner warn" role="alert">
        <span>{outcome.error}</span>
        <button className="plain" onClick={onClose}>
          Close
        </button>
      </div>
    );
  }
  const { recentConnections, skipped, withUserId } = outcome.done;
  return (
    <div className="banner info" role="status">
      <span>
        <strong>The settings of MQ Explorer Plus 1 were imported</strong>, with {recentConnections} recent connection{recentConnections === 1 ? '' : 's'}.
        {/* CON-079 */}
        {withUserId > 0 && ' MQ Explorer Plus 1 could send a user ID without checking the password, for z/OS. This version cannot: enter the password as well.'}
        {skipped.length > 0 && (
          <>
            {' '}
            <button className="link" onClick={() => setDetails(!details)}>
              {skipped.length} not imported
            </button>
          </>
        )}
        {details && (
          <ul>
            {skipped.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        )}
      </span>
      <button className="plain" onClick={onClose}>
        Close
      </button>
    </div>
  );
}
