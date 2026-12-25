import { describeRecent } from '../shared/recent.ts';
import type { AppStatus, ConnectionParams, ConnectRequest, MqError, OpenTarget, RecentConnection, Settings } from '../shared/types.ts';
import { ConnectForm } from './ConnectForm.tsx';
import { Lock } from './form.tsx';

/** An error to show, unless it was opened or the user cancelled. */
export type ConnectOutcome = 'opened' | 'cancelled' | MqError;

/** What the connect form starts with. A new `key` starts it afresh. */
export interface FormStart {
  key: number;
  target?: OpenTarget;
  mode?: 'local' | 'remote';
  recent?: RecentConnection;
  error?: MqError;
  /** What `error` is about. */
  params?: ConnectionParams;
}

export function StartPage(props: {
  status: AppStatus;
  settings: Settings;
  savedPasswords: readonly string[];
  cannotSavePasswords: string | undefined;
  recentConnections: readonly RecentConnection[];
  start: FormStart;
  /** Id of the recent connection being opened. */
  opening: string | undefined;
  /** The form is connecting. */
  connecting: boolean;
  onConnecting: (connecting: boolean) => void;
  onOpenRecent: (recent: RecentConnection) => void;
  /** Connects and opens the queue manager, or this queue of it: an empty name means it is still to be chosen. */
  onConnect: (request: ConnectRequest, queue: string) => Promise<ConnectOutcome>;
  onCancel: () => void;
}) {
  const { status, settings, recentConnections, start, opening } = props;
  // One connection at a time: only Cancel works meanwhile (UI-031).
  const waiting = props.connecting || opening !== undefined;
  return (
    <div className="start-page">
      {!status.remoteClient && (
        <div className="banner warn" role="alert">
          <strong>IBM MQ client not found.</strong> Remote connections need the IBM MQ C client.
          {status.platform.startsWith('darwin')
            ? ' On macOS, install the IBM MQ toolkit for Mac in /opt/mqm.'
            : ' Install an IBM MQ client, or use a build that bundles it.'}{' '}
          If it is in another folder, choose that folder in Settings.
        </div>
      )}
      <div className="start-columns">
        <ConnectForm
          // New defaults must show in the form, so they restart it too.
          key={`${start.key}/${settings.defaultPort}/${settings.defaultChannel}`}
          canRemote={status.remoteClient !== null}
          canLocal={status.localInstallation !== null}
          localQueueManager={status.localInstallation?.queueManager}
          settings={settings}
          savedPasswords={props.savedPasswords}
          cannotSavePasswords={props.cannotSavePasswords}
          start={start}
          busy={props.connecting}
          onBusy={props.onConnecting}
          locked={waiting}
          onConnect={props.onConnect}
          onCancel={props.onCancel}
        />
        {recentConnections.length > 0 && (
          <section className="card recent" aria-labelledby="recent-title" aria-busy={opening !== undefined}>
            <div className="recent-head">
              <h2 id="recent-title">Recent connections</h2>
              <Lock on={waiting}>
                <button className="link" onClick={() => void window.mqx.clearRecentConnections()}>
                  Clear history
                </button>
              </Lock>
            </div>
            <ul>
              {recentConnections.map((r) => {
                const { title, detail } = describeRecent(r);
                return (
                  <li key={r.id}>
                    <Lock on={waiting}>
                      <button className="open" onClick={() => props.onOpenRecent(r)}>
                        <strong>{title}</strong>
                        <span className="muted">{opening === r.id ? 'Connecting…' : detail}</span>
                      </button>
                    </Lock>
                    {opening === r.id && (
                      <button className="plain" onClick={props.onCancel}>
                        Cancel
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
