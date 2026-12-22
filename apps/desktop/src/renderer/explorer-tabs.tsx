/** Columns and filters of the Queues, Channels and Listeners tabs (spec 04 §2 to §4). */
import {
  DEFAULT_DEPTH_THRESHOLD,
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
import type { ObjectKind, QueueManagerDocument } from '../shared/types.ts';
import type { Column } from './DataGrid.tsx';
import { Check, Choice, ObjectTab } from './ObjectTab.tsx';

const QUEUE_TYPES: Record<QueueType, string> = {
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

const INHIBIT_OPTIONS: [InhibitCriterion, string][] = [
  ['any', 'Any'],
  ['allowed', 'Allowed'],
  ['inhibited', 'Inhibited'],
];

function withAny<T extends string>(labels: Record<T, string>): [T | 'any', string][] {
  return [['any', 'Any'], ...(Object.entries(labels) as [T, string][])];
}

/** Settings arrive with the settings dialog; until then EXP-030's default applies. */
const DEPTH_THRESHOLD = parseDepthThreshold(DEFAULT_DEPTH_THRESHOLD) ?? { kind: 'percent', value: 80 };

function text(value: string | undefined, warn = false) {
  return <span className={warn ? 'flag' : undefined}>{value}</span>;
}

function count(value: number | undefined) {
  return <span className={value === 0 ? 'zero' : undefined}>{value}</span>;
}

function inhibit(inhibited: boolean | undefined): string | undefined {
  return inhibited === undefined ? undefined : inhibited ? 'Inhibited' : 'Allowed';
}

const NAME = { key: 'name', label: 'Name', width: 300, grow: 3 } as const;

const QUEUE_COLUMNS: Column<QueueRow>[] = [
  { ...NAME, value: (r) => r.name },
  { key: 'type', label: 'Type', width: 110, value: (r) => r.type && QUEUE_TYPES[r.type] },
  {
    key: 'depth',
    label: 'Depth',
    width: 90,
    numeric: true,
    value: (r) => r.depth,
    render: (r) =>
      isDepthOverThreshold(r, DEPTH_THRESHOLD) ? (
        <span className="flag" title={`Over ${DEFAULT_DEPTH_THRESHOLD} of the maximum depth`}>
          ⚠ {r.depth}
        </span>
      ) : (
        count(r.depth)
      ),
  },
  { key: 'maxDepth', label: 'Max depth', width: 100, numeric: true, value: (r) => r.maxDepth },
  { key: 'get', label: 'Get', width: 90, value: (r) => inhibit(r.getInhibited), render: (r) => text(inhibit(r.getInhibited), r.getInhibited) },
  { key: 'put', label: 'Put', width: 90, value: (r) => inhibit(r.putInhibited), render: (r) => text(inhibit(r.putInhibited), r.putInhibited) },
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
  { key: 'status', label: 'Status', width: 120, value: (r) => r.status && CHANNEL_STATUSES[r.status] },
  {
    key: 'inDoubt',
    label: 'In doubt',
    width: 90,
    value: (r) => (r.inDoubt === undefined ? undefined : r.inDoubt ? 'Yes' : 'No'),
    render: (r) => (r.inDoubt === undefined ? null : text(r.inDoubt ? 'Yes' : 'No', r.inDoubt)),
  },
  { key: 'connection', label: 'Connection name', width: 200, grow: 2, value: (r) => r.connectionName },
  { key: 'xmit', label: 'Transmission queue', width: 200, grow: 2, value: (r) => r.transmissionQueue },
];

const LISTENER_COLUMNS: Column<ListenerRow>[] = [
  { ...NAME, value: (r) => r.name },
  { key: 'protocol', label: 'Protocol', width: 120, value: (r) => r.protocol && PROTOCOLS[r.protocol] },
  { key: 'ip', label: 'IP', width: 140, grow: 1, value: (r) => r.ip },
  { key: 'port', label: 'Port', width: 90, numeric: true, value: (r) => r.port },
  { key: 'status', label: 'Status', width: 120, value: (r) => r.status && LISTENER_STATUSES[r.status] },
];

export function ExplorerTab({ kind, doc, visible, lost }: { kind: ObjectKind; doc: QueueManagerDocument; visible: boolean; lost: boolean }) {
  const common = { connectionId: doc.connectionId, visible, lost };
  const base = { nameContains: '', includeSystem: includeSystemByDefault(doc.filter) };
  switch (kind) {
    case 'queues':
      return (
        <ObjectTab<'queues', QueueCriteria>
          {...common}
          kind="queues"
          label="Queues"
          initialCriteria={{ ...base, type: 'any', get: 'any', put: 'any', withMessagesOnly: false }}
          matches={matchesQueue}
          columns={QUEUE_COLUMNS}
          filters={(c, change) => (
            <>
              <Choice label="Type" value={c.type} options={withAny(QUEUE_TYPES)} onChange={(type) => change({ type })} />
              <Choice label="Get" value={c.get} options={INHIBIT_OPTIONS} onChange={(get) => change({ get })} />
              <Choice label="Put" value={c.put} options={INHIBIT_OPTIONS} onChange={(put) => change({ put })} />
              <Check label="With messages" checked={c.withMessagesOnly} onChange={(withMessagesOnly) => change({ withMessagesOnly })} />
            </>
          )}
        />
      );
    case 'channels':
      return (
        <ObjectTab<'channels', ChannelCriteria>
          {...common}
          kind="channels"
          label="Channels"
          initialCriteria={{ ...base, type: 'any', status: 'any', inDoubtOnly: false }}
          matches={matchesChannel}
          columns={CHANNEL_COLUMNS}
          filters={(c, change) => (
            <>
              <Choice label="Type" value={c.type} options={withAny(CHANNEL_TYPES)} onChange={(type) => change({ type })} />
              <Choice label="Status" value={c.status} options={withAny(CHANNEL_STATUSES)} onChange={(status) => change({ status })} />
              <Check label="In doubt only" checked={c.inDoubtOnly} onChange={(inDoubtOnly) => change({ inDoubtOnly })} />
            </>
          )}
        />
      );
    case 'listeners':
      return (
        <ObjectTab<'listeners', ListenerCriteria>
          {...common}
          kind="listeners"
          label="Listeners"
          initialCriteria={{ ...base, status: 'any' }}
          matches={matchesListener}
          columns={LISTENER_COLUMNS}
          filters={(c, change) => <Choice label="Status" value={c.status} options={withAny(LISTENER_STATUSES)} onChange={(status) => change({ status })} />}
        />
      );
  }
}
