import { describeRecent } from '../shared/recent.ts';
import type { AppStatus, ConnectRequest, MqError, OpenTarget, RecentConnection, Settings } from '../shared/types.ts';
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
}

export function StartPage(props: {
  status: AppStatus;
  settings: Settings;
  savedPasswords: readonly string[];
  cannotSavePasswords: string | undefined;
  recentConnections: readonly RecentConnection[];
  start: FormStart;
  /** The form is connecting. */
  connecting: boolean;
  onConnecting: (connecting: boolean) => void;
  /** Fills in the form; nothing connects yet (CON-032). */
  onChooseRecent: (recent: RecentConnection) => void;
  /** Connects and opens the queue manager, or this queue of it: an empty name means it is still to be chosen. */
  onConnect: (request: ConnectRequest, queue: string) => Promise<ConnectOutcome>;
  onCancel: () => void;
}) {
  const { status, settings, recentConnections, start, connecting } = props;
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
          onMac={status.platform.startsWith('darwin')}
          localQueueManager={status.localInstallation?.queueManager}
          settings={settings}
          savedPasswords={props.savedPasswords}
          cannotSavePasswords={props.cannotSavePasswords}
          start={start}
          busy={connecting}
          onBusy={props.onConnecting}
          onConnect={props.onConnect}
          onCancel={props.onCancel}
        />
        {recentConnections.length > 0 && (
          <section className="card recent" aria-labelledby="recent-title">
            <Lock on={connecting}>
              <div className="recent-head">
                <h2 id="recent-title">Recent connections</h2>
                <button className="link" onClick={() => void window.mqx.clearRecentConnections()}>
                  Clear history
                </button>
              </div>
              <ul>
                {recentConnections.map((r) => {
                  const { title, detail } = describeRecent(r);
                  return (
                    <li key={r.id}>
                      <button className="open" title="Fill in the form with this connection" onClick={() => props.onChooseRecent(r)}>
                        <strong>{title}</strong>
                        <span className="muted">{detail}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Lock>
          </section>
        )}
      </div>
    </div>
  );
}
