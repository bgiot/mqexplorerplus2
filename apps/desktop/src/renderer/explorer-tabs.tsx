/** Columns and filters of the Queues, Channels and Listeners tabs (spec 04 §2 to §4). */
import { useMemo, useState } from 'react';
import {
  includeSystemByDefault,
  isDepthOverThreshold,
  matchesChannel,
  matchesListener,
  matchesQueue,
  parseDepthThreshold,
  type ChannelCriteria,
  type ChannelRow,
  type ChannelStatus,
  type ChannelType,
  type InhibitCriterion,
  type ListenerCriteria,
  type ListenerProtocol,
  type ListenerRow,
  type ListenerStatus,
  type QueueCriteria,
  type QueueRow,
  type QueueType,
} from '@mqx/mq-core';
import type { ObjectKind, QueueManagerDocument, Settings } from '../shared/types.ts';
import type { Column } from './DataGrid.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { useObjectJob } from './JobPanel.tsx';
import { useChannelActions, useListenerActions, useQueueActions, type Refresh } from './object-actions.tsx';
import { Check, Choice, ObjectTab, type BaseCriteria, type TabProps } from './ObjectTab.tsx';
import { PutDialog } from './PutDialog.tsx';

export const QUEUE_TYPES: Record<QueueType, string> = {
  local: 'Local',
  transmission: 'Transmission',
  alias: 'Alias',
  remote: 'Remote',
  model: 'Model',
  unknown: 'Unknown',
};

const CHANNEL_TYPES: Record<ChannelType, string> = {
  amqp: 'AMQP',
  'client-connection': 'Client-connection',
  'server-connection': 'Server-connection',
  sender: 'Sender',
  receiver: 'Receiver',
  server: 'Server',
  requester: 'Requester',
  'cluster-sender': 'Cluster-sender',
  'cluster-receiver': 'Cluster-receiver',
  mqtt: 'MQTT',
  unknown: 'Unknown',
};

const CHANNEL_STATUSES: Record<ChannelStatus, string> = {
  inactive: 'Inactive',
  binding: 'Binding',
  starting: 'Starting',
  running: 'Running',
  stopping: 'Stopping',
  retrying: 'Retrying',
  stopped: 'Stopped',
  requesting: 'Requesting',
  paused: 'Paused',
  disconnected: 'Disconnected',
  initializing: 'Initializing',
  switching: 'Switching',
  unknown: 'Unknown',
};

const PROTOCOLS: Record<ListenerProtocol, string> = { tcp: 'TCP', lu62: 'LU62', netbios: 'NETBIOS', spx: 'SPX', unknown: 'Unknown' };

const LISTENER_STATUSES: Record<ListenerStatus, string> = {
  starting: 'Starting',
  running: 'Running',
  stopping: 'Stopping',
  stopped: 'Stopped',
  retrying: 'Retrying',
  unknown: 'Unknown',
};

/** Icon and colour of the statuses that are not on their way to another one. */
const STATUS_ICONS: Partial<Record<ChannelStatus | ListenerStatus, [IconName, string]>> = {
  running: ['ok', 'ok'],
  retrying: ['warning', 'warn'],
  stopped: ['stopped', 'bad'],
  inactive: ['idle', 'off'],
  disconnected: ['idle', 'off'],
  paused: ['idle', 'off'],
  unknown: ['idle', 'off'],
};

function status<S extends ChannelStatus | ListenerStatus>(value: S | undefined, labels: Record<S, string>) {
  if (value === undefined) return null;
  const [icon, tone] = STATUS_ICONS[value] ?? ['busy', 'busy'];
  return (
    <span className={`status-${tone}`}>
      <Icon name={icon} />
      {labels[value]}
    </span>
  );
}

const INHIBIT_OPTIONS: [InhibitCriterion, string][] = [
  ['any', 'Any'],
  ['allowed', 'Allowed'],
  ['inhibited', 'Inhibited'],
];

function withAny<T extends string>(labels: Record<T, string>): [T | 'any', string][] {
  return [['any', 'Any'], ...(Object.entries(labels) as [T, string][])];
}

function text(value: string | undefined, warn = false) {
  return <span className={warn ? 'flag' : undefined}>{value}</span>;
}

function count(value: number | undefined) {
  return <span className={value === 0 ? 'zero' : undefined}>{value}</span>;
}

function inhibit(inhibited: boolean | undefined): string | undefined {
  return inhibited === undefined ? undefined : inhibited ? 'Inhibited' : 'Allowed';
}

/** The same locks as in the menu that changes it. */
function access(inhibited: boolean | undefined) {
  if (inhibited === undefined) return null;
  return (
    <span className={`flag ${inhibited ? 'inhibited' : 'allowed'}`}>
      <Icon name={inhibited ? 'lock' : 'unlock'} />
      {inhibit(inhibited)}
    </span>
  );
}

function isOver(row: QueueRow, threshold: string): boolean {
  const parsed = parseDepthThreshold(threshold);
  return parsed !== undefined && isDepthOverThreshold(row, parsed);
}

const NAME = { key: 'name', label: 'Name', width: 300, grow: 3 } as const;

const queueColumns = (threshold: string): Column<QueueRow>[] => [
  { ...NAME, value: (r) => r.name },
  { key: 'type', label: 'Type', width: 110, value: (r) => r.type && QUEUE_TYPES[r.type] },
  {
    key: 'depth',
    label: 'Depth',
    width: 90,
    numeric: true,
    value: (r) => r.depth,
    render: (r) =>
      isOver(r, threshold) ? (
        <span className="flag" title={threshold.endsWith('%') ? `Over ${threshold} of the maximum depth` : `Over ${threshold} messages`}>
          ⚠ {r.depth}
        </span>
      ) : (
        count(r.depth)
      ),
  },
  { key: 'maxDepth', label: 'Max depth', width: 100, numeric: true, value: (r) => r.maxDepth },
  { key: 'get', label: 'Get', width: 115, value: (r) => inhibit(r.getInhibited), render: (r) => access(r.getInhibited) },
  { key: 'put', label: 'Put', width: 115, value: (r) => inhibit(r.putInhibited), render: (r) => access(r.putInhibited) },
  { key: 'openInput', label: 'Open read', width: 95, numeric: true, value: (r) => r.openInput, render: (r) => count(r.openInput) },
  { key: 'openOutput', label: 'Open write', width: 95, numeric: true, value: (r) => r.openOutput, render: (r) => count(r.openOutput) },
  {
    key: 'uncommitted',
    label: 'Uncommitted',
    width: 110,
    numeric: true,
    value: (r) => (r.uncommitted === 'unknown' ? undefined : r.uncommitted),
    render: (r) => (r.uncommitted === 'unknown' ? <span title="Needs access to the command server">?</span> : count(r.uncommitted)),
  },
  { key: 'base', label: 'Underlying name', width: 160, grow: 1, value: (r) => r.baseQueue },
  { key: 'remote', label: 'Remote queue', width: 160, grow: 1, value: (r) => r.remoteQueue },
  { key: 'remoteQm', label: 'Remote queue manager', width: 170, grow: 1, value: (r) => r.remoteQueueManager },
  { key: 'xmit', label: 'Transmission queue', width: 160, grow: 1, value: (r) => r.transmissionQueue },
];

const CHANNEL_COLUMNS: Column<ChannelRow>[] = [
  { ...NAME, value: (r) => r.name },
  { key: 'type', label: 'Type', width: 150, value: (r) => r.type && CHANNEL_TYPES[r.type] },
  { key: 'status', label: 'Status', width: 120, value: (r) => r.status && CHANNEL_STATUSES[r.status], render: (r) => status(r.status, CHANNEL_STATUSES) },
  {
    key: 'inDoubt',
    label: 'In doubt',
    width: 90,
    value: (r) => (r.inDoubt === undefined ? undefined : r.inDoubt ? 'Yes' : 'No'),
    render: (r) => (r.inDoubt === undefined ? null : text(r.inDoubt ? 'Yes' : 'No', r.inDoubt)),
  },
  {
    key: 'messages',
    label: 'Messages',
    width: 100,
    numeric: true,
    value: (r) => r.messages,
    render: (r) => (r.messages !== undefined && r.type === 'server-connection' ? <span title="MQI calls: MQ counts those for a server-connection channel">{r.messages}</span> : r.messages),
  },
  {
    key: 'lastMessage',
    label: 'Last message',
    width: 160,
    value: (r) => r.lastMessage,
    render: (r) => r.lastMessage && <span title="In the time zone of the queue manager">{r.lastMessage}</span>,
  },
  { key: 'connection', label: 'Connection name', width: 200, grow: 2, value: (r) => r.connectionName },
  { key: 'xmit', label: 'Transmission queue', width: 200, grow: 2, value: (r) => r.transmissionQueue },
];

const LISTENER_COLUMNS: Column<ListenerRow>[] = [
  { ...NAME, value: (r) => r.name },
  { key: 'protocol', label: 'Protocol', width: 120, value: (r) => r.protocol && PROTOCOLS[r.protocol] },
  { key: 'ip', label: 'IP', width: 140, grow: 1, value: (r) => r.ip },
  { key: 'port', label: 'Port', width: 90, numeric: true, value: (r) => r.port },
  { key: 'status', label: 'Status', width: 120, value: (r) => r.status && LISTENER_STATUSES[r.status], render: (r) => status(r.status, LISTENER_STATUSES) },
];

/** Messages can be browsed on local queues, and through an alias. */
const canBrowse = (q: QueueRow) => !q.deleted && (q.type === 'local' || q.type === 'transmission' || q.type === 'alias');

const canPut = (q: QueueRow | undefined): q is QueueRow => q !== undefined && !q.deleted && q.type !== 'model' && q.type !== undefined;

export function ExplorerTab({
  kind,
  doc,
  onBrowse,
  ...rest
}: { kind: ObjectKind; doc: QueueManagerDocument; settings: Settings; onBrowse: (queue: string) => void } & Omit<TabProps, 'connectionId' | 'info'>) {
  const common = { connectionId: doc.connectionId, info: doc.info, ...rest };
  const base = { nameContains: '', includeSystem: includeSystemByDefault(doc.filter) };
  switch (kind) {
    case 'queues':
      return <QueuesTab doc={doc} onBrowse={onBrowse} common={common} base={base} />;
    case 'channels':
      return <ChannelsTab doc={doc} common={common} base={base} />;
    case 'listeners':
      return <ListenersTab common={common} base={base} />;
  }
}

function QueuesTab({ doc, onBrowse, common, base }: { doc: QueueManagerDocument; onBrowse: (queue: string) => void; common: TabProps; base: BaseCriteria }) {
  const { connectionId, settings } = common;
  const columns = useMemo(() => queueColumns(settings.depthWarningThreshold), [settings.depthWarningThreshold]);
  const job = useObjectJob(common.lost);
  const queueActions = useQueueActions(connectionId, job.job);
  const [putTo, setPutTo] = useState<{ queue: string; refresh: Refresh } | undefined>();

  /** In a long list the details arrive late: read this queue first when its type is not known yet. */
  async function open(q: QueueRow) {
    if (common.lost || q.deleted) return;
    let row: QueueRow | undefined = q;
    if (q.type === undefined) {
      const result = await window.mqx.describeObjects(connectionId, 'queues', [q.name]);
      row = result.ok ? result.value[0] : undefined;
    }
    if (row && canBrowse(row)) onBrowse(row.name);
  }

  return (
    <>
      <ObjectTab<'queues', QueueCriteria>
        {...common}
        blocked={common.blocked || putTo !== undefined || Boolean(queueActions.dialog)}
        kind="queues"
        label="Queues"
        initialCriteria={{ ...base, type: 'any', get: 'any', put: 'any', withMessagesOnly: false }}
        matches={matchesQueue}
        columns={columns}
        onOpen={(q) => void open(q)}
        job={job}
        actions={(refresh) => [
          {
            label: 'Browse',
            icon: 'browse',
            title: 'Show the messages of the selected queues (or double-click a queue)',
            button: true,
            enabled: (rows) => rows.some(canBrowse),
            run: (rows) => rows.filter(canBrowse).forEach((q) => onBrowse(q.name)),
          },
          {
            label: 'Put message…',
            icon: 'put',
            title: 'Put a message to the selected queue',
            button: true,
            enabled: (rows) => rows.length === 1 && canPut(rows[0]),
            run: ([row]) => row && setPutTo({ queue: row.name, refresh }),
          },
          ...queueActions.actions(refresh),
        ]}
        filters={(c, change) => (
          <>
            <Choice label="Type" value={c.type} options={withAny(QUEUE_TYPES)} onChange={(type) => change({ type })} />
            <Choice label="Get" value={c.get} options={INHIBIT_OPTIONS} onChange={(get) => change({ get })} />
            <Choice label="Put" value={c.put} options={INHIBIT_OPTIONS} onChange={(put) => change({ put })} />
            <Check label="With messages" checked={c.withMessagesOnly} onChange={(withMessagesOnly) => change({ withMessagesOnly })} />
          </>
        )}
      />
      {queueActions.dialog}
      {putTo && (
        <PutDialog
          connectionId={connectionId}
          queue={putTo.queue}
          defaultCcsid={doc.info.ccsid}
          settings={settings}
          onClose={(changed) => {
            setPutTo(undefined);
            if (changed) putTo.refresh([putTo.queue]);
          }}
        />
      )}
    </>
  );
}

function ChannelsTab({ doc, common, base }: { doc: QueueManagerDocument; common: TabProps; base: BaseCriteria }) {
  const job = useObjectJob(common.lost);
  const { actions, dialog } = useChannelActions(common.connectionId, doc.info.channel, job.job);
  return (
    <>
      <ObjectTab<'channels', ChannelCriteria>
        {...common}
        blocked={common.blocked || Boolean(dialog)}
        kind="channels"
        label="Channels"
        initialCriteria={{ ...base, type: 'any', status: 'any', inDoubtOnly: false }}
        matches={matchesChannel}
        columns={CHANNEL_COLUMNS}
        job={job}
        actions={actions}
        settles
        filters={(c, change) => (
          <>
            <Choice label="Type" value={c.type} options={withAny(CHANNEL_TYPES)} onChange={(type) => change({ type })} />
            <Choice label="Status" value={c.status} options={withAny(CHANNEL_STATUSES)} onChange={(status) => change({ status })} />
            <Check label="In doubt only" checked={c.inDoubtOnly} onChange={(inDoubtOnly) => change({ inDoubtOnly })} />
          </>
        )}
      />
      {dialog}
    </>
  );
}

function ListenersTab({ common, base }: { common: TabProps; base: BaseCriteria }) {
  const job = useObjectJob(common.lost);
  const { actions, dialog } = useListenerActions(common.connectionId, job.job);
  return (
    <>
      <ObjectTab<'listeners', ListenerCriteria>
        {...common}
        blocked={common.blocked || Boolean(dialog)}
        kind="listeners"
        label="Listeners"
        initialCriteria={{ ...base, status: 'any' }}
        matches={matchesListener}
        columns={LISTENER_COLUMNS}
        job={job}
        actions={actions}
        settles
        filters={(c, change) => <Choice label="Status" value={c.status} options={withAny(LISTENER_STATUSES)} onChange={(status) => change({ status })} />}
      />
      {dialog}
    </>
  );
}
