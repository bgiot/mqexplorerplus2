import { describeRecent } from '../shared/recent.ts';
import type { AppStatus, ConnectionParams, MqError, OpenTarget, QueueManagerDocument, RecentConnection, Settings } from '../shared/types.ts';
import { ConnectForm } from './ConnectForm.tsx';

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
  onOpenRecent: (recent: RecentConnection) => void;
  onOpened: (doc: QueueManagerDocument) => void;
  /** Connected to open a queue: an empty name means it is still to be chosen. Returns an error to show. */
  onOpenQueue: (doc: QueueManagerDocument, queue: string) => Promise<MqError | undefined>;
}) {
  const { status, settings, recentConnections, start, opening } = props;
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
          onOpened={props.onOpened}
          onOpenQueue={props.onOpenQueue}
        />
        {recentConnections.length > 0 && (
          <section className="card recent" aria-labelledby="recent-title" aria-busy={opening !== undefined}>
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
                    <button onClick={() => props.onOpenRecent(r)} disabled={opening !== undefined}>
                      <strong>{title}</strong>
                      <span className="muted">{opening === r.id ? 'Connecting…' : detail}</span>
                    </button>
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
