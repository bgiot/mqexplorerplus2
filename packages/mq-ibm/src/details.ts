/**
 * Object details over PCF (spec 08 §3.2, §3.4, §3.5). Works on a `send` function and never touches the MQ
 * client, so the mapping can be unit tested without it.
 */
import type {
  ChannelRow,
  ChannelStatus,
  ChannelType,
  ListenerProtocol,
  ListenerRow,
  ListenerStatus,
  QueueRow,
  QueueType,
} from '@mqx/mq-core';
import { findParameter, MQ, PcfError, trimMq, type PcfMessage, type PcfParameterInput } from '@mqx/pcf';

export type SendPcf = (command: number, parameters: readonly PcfParameterInput[]) => PcfMessage[];

const CHANNEL_TYPES: Record<number, ChannelType> = {
  [MQ.MQCHT_SENDER]: 'sender',
  [MQ.MQCHT_SERVER]: 'server',
  [MQ.MQCHT_RECEIVER]: 'receiver',
  [MQ.MQCHT_REQUESTER]: 'requester',
  [MQ.MQCHT_CLNTCONN]: 'client-connection',
  [MQ.MQCHT_SVRCONN]: 'server-connection',
  [MQ.MQCHT_CLUSRCVR]: 'cluster-receiver',
  [MQ.MQCHT_CLUSSDR]: 'cluster-sender',
  [MQ.MQCHT_MQTT]: 'mqtt',
  [MQ.MQCHT_AMQP]: 'amqp',
};

const CHANNEL_STATUSES: Record<number, ChannelStatus> = {
  [MQ.MQCHS_INACTIVE]: 'inactive',
  [MQ.MQCHS_BINDING]: 'binding',
  [MQ.MQCHS_STARTING]: 'starting',
  [MQ.MQCHS_RUNNING]: 'running',
  [MQ.MQCHS_STOPPING]: 'stopping',
  [MQ.MQCHS_RETRYING]: 'retrying',
  [MQ.MQCHS_STOPPED]: 'stopped',
  [MQ.MQCHS_REQUESTING]: 'requesting',
  [MQ.MQCHS_PAUSED]: 'paused',
  [MQ.MQCHS_DISCONNECTED]: 'disconnected',
  [MQ.MQCHS_INITIALIZING]: 'initializing',
  [MQ.MQCHS_SWITCHING]: 'switching',
};

const PROTOCOLS: Record<number, ListenerProtocol> = {
  [MQ.MQXPT_LU62]: 'lu62',
  [MQ.MQXPT_TCP]: 'tcp',
  [MQ.MQXPT_NETBIOS]: 'netbios',
  [MQ.MQXPT_SPX]: 'spx',
};

const LISTENER_STATUSES: Record<number, ListenerStatus> = {
  [MQ.MQSVC_STATUS_STOPPED]: 'stopped',
  [MQ.MQSVC_STATUS_STARTING]: 'starting',
  [MQ.MQSVC_STATUS_RUNNING]: 'running',
  [MQ.MQSVC_STATUS_STOPPING]: 'stopping',
  [MQ.MQSVC_STATUS_RETRYING]: 'retrying',
};

const str = (id: number, value: string): PcfParameterInput => ({ kind: 'string', id, value });
const int = (id: number, value: number): PcfParameterInput => ({ kind: 'int', id, value });
const ints = (id: number, values: number[]): PcfParameterInput => ({ kind: 'int-list', id, values });

function optInt(m: PcfMessage, id: number): number | undefined {
  const p = findParameter(m, id);
  return p?.kind === 'int' ? p.value : undefined;
}

/** A blank string attribute means "not set". */
function optString(m: PcfMessage, id: number): string | undefined {
  const p = findParameter(m, id);
  return p?.kind === 'string' ? trimMq(p.value) || undefined : undefined;
}

function first(replies: PcfMessage[], what: string): PcfMessage {
  const m = replies[0];
  if (!m) throw new Error(`Empty reply to ${what}`);
  return m;
}

export function hasPcfReason(e: unknown, ...reasons: number[]): boolean {
  return e instanceof PcfError && reasons.includes(e.reason);
}

/** Drops undefined values, so rows stay small and merging partial rows never erases known fields. */
export function compact<T extends object>(row: T): T {
  return Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)) as T;
}

export function queueType(type: number | undefined, usage: number | undefined): QueueType {
  switch (type) {
    case MQ.MQQT_LOCAL:
      return usage === MQ.MQUS_TRANSMISSION ? 'transmission' : 'local';
    case MQ.MQQT_ALIAS:
      return 'alias';
    case MQ.MQQT_REMOTE:
      return 'remote';
    case MQ.MQQT_MODEL:
      return 'model';
    default:
      return 'unknown';
  }
}

export function hasQueueStatus(row: QueueRow): boolean {
  return row.type === 'local' || row.type === 'transmission';
}

/** MQO-001 */
export function queueManagerCcsid(send: SendPcf): number | undefined {
  return optInt(first(send(MQ.MQCMD_INQUIRE_Q_MGR, [ints(MQ.MQIACF_Q_MGR_ATTRS, [MQ.MQIA_CODED_CHAR_SET_ID])]), 'MQCMD_INQUIRE_Q_MGR'), MQ.MQIA_CODED_CHAR_SET_ID);
}

/** Spec 08 §3.2 step 1. */
export function queueAttributes(send: SendPcf, name: string): QueueRow {
  const m = first(
    send(MQ.MQCMD_INQUIRE_Q, [
      str(MQ.MQCA_Q_NAME, name),
      ints(MQ.MQIACF_Q_ATTRS, [
        MQ.MQIA_Q_TYPE,
        MQ.MQIA_USAGE,
        MQ.MQCA_BASE_Q_NAME,
        MQ.MQIA_MAX_Q_DEPTH,
        MQ.MQIA_INHIBIT_GET,
        MQ.MQIA_INHIBIT_PUT,
        MQ.MQCA_REMOTE_Q_MGR_NAME,
        MQ.MQCA_REMOTE_Q_NAME,
        MQ.MQCA_XMIT_Q_NAME,
      ]),
    ]),
    'MQCMD_INQUIRE_Q',
  );
  const get = optInt(m, MQ.MQIA_INHIBIT_GET);
  const put = optInt(m, MQ.MQIA_INHIBIT_PUT);
  return compact<QueueRow>({
    name,
    type: queueType(optInt(m, MQ.MQIA_Q_TYPE), optInt(m, MQ.MQIA_USAGE)),
    maxDepth: optInt(m, MQ.MQIA_MAX_Q_DEPTH),
    getInhibited: get === undefined ? undefined : get === MQ.MQQA_GET_INHIBITED,
    putInhibited: put === undefined ? undefined : put === MQ.MQQA_PUT_INHIBITED,
    baseQueue: optString(m, MQ.MQCA_BASE_Q_NAME),
    remoteQueue: optString(m, MQ.MQCA_REMOTE_Q_NAME),
    remoteQueueManager: optString(m, MQ.MQCA_REMOTE_Q_MGR_NAME),
    transmissionQueue: optString(m, MQ.MQCA_XMIT_Q_NAME),
  });
}

/** Spec 08 §3.2 step 2: Local and Transmission queues only. */
export function queueStatus(send: SendPcf, name: string): Partial<QueueRow> {
  const m = first(
    send(MQ.MQCMD_INQUIRE_Q_STATUS, [
      str(MQ.MQCA_Q_NAME, name),
      ints(MQ.MQIACF_Q_STATUS_ATTRS, [
        MQ.MQIA_CURRENT_Q_DEPTH,
        MQ.MQIA_OPEN_INPUT_COUNT,
        MQ.MQIA_OPEN_OUTPUT_COUNT,
        MQ.MQIACF_UNCOMMITTED_MSGS,
      ]),
    ]),
    'MQCMD_INQUIRE_Q_STATUS',
  );
  return compact<Partial<QueueRow>>({
    depth: optInt(m, MQ.MQIA_CURRENT_Q_DEPTH),
    openInput: optInt(m, MQ.MQIA_OPEN_INPUT_COUNT),
    openOutput: optInt(m, MQ.MQIA_OPEN_OUTPUT_COUNT),
    uncommitted: optInt(m, MQ.MQIACF_UNCOMMITTED_MSGS),
  });
}

/** MQ writes `yyyy-mm-dd` and `hh.mm.ss`, or blanks when there was no message yet. */
function lastMessage(m: PcfMessage): string | undefined {
  const date = optString(m, MQ.MQCACH_LAST_MSG_DATE);
  const time = optString(m, MQ.MQCACH_LAST_MSG_TIME);
  return date && time ? `${date} ${time.replaceAll('.', ':')}` : undefined;
}

/**
 * MQO-031: a channel can have several current instances (server connections, receivers). The row shows
 * Running if any instance runs, otherwise the first instance's status; in doubt if any instance is. Messages are
 * added up, and the last message is that of the instance that had one last (MQO-030).
 */
function channelInstances(replies: PcfMessage[]): Pick<ChannelRow, 'status' | 'inDoubt' | 'messages' | 'lastMessage'> {
  const statuses = replies.map((m) => CHANNEL_STATUSES[optInt(m, MQ.MQIACH_CHANNEL_STATUS) ?? -1] ?? 'unknown');
  const counts = replies.flatMap((m) => optInt(m, MQ.MQIACH_MSGS) ?? []);
  const times = replies.flatMap((m) => lastMessage(m) ?? []);
  return compact({
    status: statuses.includes('running') ? 'running' : (statuses[0] ?? 'inactive'),
    inDoubt: replies.some((m) => optInt(m, MQ.MQIACH_INDOUBT_STATUS) === MQ.MQCHIDS_INDOUBT),
    messages: counts.length === 0 ? undefined : counts.reduce((sum, n) => sum + n, 0),
    lastMessage: times.sort().at(-1),
  });
}

/** Spec 08 §3.4. */
export function channelDefinition(send: SendPcf, name: string): ChannelRow {
  const replies = send(MQ.MQCMD_INQUIRE_CHANNEL, [
    str(MQ.MQCACH_CHANNEL_NAME, name),
    ints(MQ.MQIACF_CHANNEL_ATTRS, [
      MQ.MQCACH_CHANNEL_NAME,
      MQ.MQIACH_CHANNEL_TYPE,
      MQ.MQCACH_CONNECTION_NAME,
      MQ.MQCACH_XMIT_Q_NAME,
    ]),
  ]);
  // A client-connection definition often shares its name with the server connection: show the latter.
  const m = replies.find((r) => optInt(r, MQ.MQIACH_CHANNEL_TYPE) !== MQ.MQCHT_CLNTCONN) ?? first(replies, 'MQCMD_INQUIRE_CHANNEL');
  return compact<ChannelRow>({
    name,
    type: CHANNEL_TYPES[optInt(m, MQ.MQIACH_CHANNEL_TYPE) ?? -1] ?? 'unknown',
    connectionName: optString(m, MQ.MQCACH_CONNECTION_NAME),
    transmissionQueue: optString(m, MQ.MQCACH_XMIT_Q_NAME),
  });
}

export function channelStatus(send: SendPcf, name: string): Pick<ChannelRow, 'status' | 'inDoubt' | 'messages' | 'lastMessage'> {
  try {
    return channelInstances(
      send(MQ.MQCMD_INQUIRE_CHANNEL_STATUS, [
        str(MQ.MQCACH_CHANNEL_NAME, name),
        int(MQ.MQIACH_CHANNEL_INSTANCE_TYPE, MQ.MQOT_CURRENT_CHANNEL),
        ints(MQ.MQIACH_CHANNEL_INSTANCE_ATTRS, [
          MQ.MQCACH_CHANNEL_NAME,
          MQ.MQIACH_CHANNEL_STATUS,
          MQ.MQIACH_INDOUBT_STATUS,
          MQ.MQIACH_MSGS,
          MQ.MQCACH_LAST_MSG_DATE,
          MQ.MQCACH_LAST_MSG_TIME,
        ]),
      ]),
    );
  } catch (e) {
    if (hasPcfReason(e, MQ.MQRCCF_CHL_STATUS_NOT_FOUND)) return { status: 'inactive', inDoubt: false };
    throw e;
  }
}

/** Spec 08 §3.5. IP and port exist only for TCP listeners. */
export function listenerDefinition(send: SendPcf, name: string): ListenerRow {
  const m = first(send(MQ.MQCMD_INQUIRE_LISTENER, [str(MQ.MQCACH_LISTENER_NAME, name)]), 'MQCMD_INQUIRE_LISTENER');
  const protocol = PROTOCOLS[optInt(m, MQ.MQIACH_XMIT_PROTOCOL_TYPE) ?? -1] ?? 'unknown';
  const tcp = protocol === 'tcp';
  return compact<ListenerRow>({
    name,
    protocol,
    ip: tcp ? optString(m, MQ.MQCACH_IP_ADDRESS) : undefined,
    port: tcp ? optInt(m, MQ.MQIACH_PORT) || undefined : undefined,
  });
}

export function listenerStatus(send: SendPcf, name: string): Pick<ListenerRow, 'status'> {
  try {
    const m = first(send(MQ.MQCMD_INQUIRE_LISTENER_STATUS, [str(MQ.MQCACH_LISTENER_NAME, name)]), 'MQCMD_INQUIRE_LISTENER_STATUS');
    return { status: LISTENER_STATUSES[optInt(m, MQ.MQIACH_LISTENER_STATUS) ?? -1] ?? 'unknown' };
  } catch (e) {
    // Queue managers answer 2085 for a listener that exists but is not running.
    if (hasPcfReason(e, MQ.MQRC_UNKNOWN_OBJECT_NAME, MQ.MQRCCF_LSTR_STATUS_NOT_FOUND)) return { status: 'stopped' };
    throw e;
  }
}
