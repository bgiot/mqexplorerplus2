/**
 * Rows of the queue manager explorer (spec 04 §2 to §4). Plain data: they cross process boundaries.
 * A field that does not apply to the object, or could not be read (EXP-008), is absent.
 */
import type { MqError } from './errors.ts';

export type QueueType = 'local' | 'transmission' | 'alias' | 'remote' | 'model' | 'unknown';

interface ObjectRow {
  name: string;
  /** The object no longer exists (spec 08 §3.2 step 4). */
  deleted?: boolean;
  /** Why some or all details are missing (EXP-008). */
  error?: MqError;
}

export interface QueueRow extends ObjectRow {
  type?: QueueType;
  depth?: number;
  maxDepth?: number;
  getInhibited?: boolean;
  putInhibited?: boolean;
  openInput?: number;
  openOutput?: number;
  /** 'unknown' when only the MQINQ fallback worked, shown as `?`. */
  uncommitted?: number | 'unknown';
  baseQueue?: string;
  remoteQueue?: string;
  remoteQueueManager?: string;
  transmissionQueue?: string;
}

export type ChannelType =
  | 'amqp'
  | 'client-connection'
  | 'server-connection'
  | 'sender'
  | 'receiver'
  | 'server'
  | 'requester'
  | 'cluster-sender'
  | 'cluster-receiver'
  | 'mqtt'
  | 'unknown';

export type ChannelStatus =
  | 'inactive'
  | 'binding'
  | 'starting'
  | 'running'
  | 'stopping'
  | 'retrying'
  | 'stopped'
  | 'requesting'
  | 'paused'
  | 'disconnected'
  | 'initializing'
  | 'switching'
  | 'unknown';

export interface ChannelRow extends ObjectRow {
  type?: ChannelType;
  status?: ChannelStatus;
  inDoubt?: boolean;
  /** Since the channel started, over all its instances. MQI calls for a server connection. */
  messages?: number;
  /** `yyyy-mm-dd hh:mm:ss`, in the time zone of the queue manager, which MQ does not tell. */
  lastMessage?: string;
  connectionName?: string;
  transmissionQueue?: string;
}

export type ListenerProtocol = 'tcp' | 'lu62' | 'netbios' | 'spx' | 'unknown';
export type ListenerStatus = 'starting' | 'running' | 'stopping' | 'stopped' | 'retrying' | 'unknown';

export interface ListenerRow extends ObjectRow {
  protocol?: ListenerProtocol;
  ip?: string;
  port?: number;
  status?: ListenerStatus;
}

/** Row type of each explorer tab. */
export interface ObjectRows {
  queues: QueueRow;
  channels: ChannelRow;
  listeners: ListenerRow;
}

// ---------------------------------------------------------------------------
// Depth warning (EXP-030)

export type DepthThreshold = { kind: 'absolute'; value: number } | { kind: 'percent'; value: number };

export const DEFAULT_DEPTH_THRESHOLD = '80%';

/** `^\d+$` or `0%` to `100%`; undefined when the text is not valid. */
export function parseDepthThreshold(text: string): DepthThreshold | undefined {
  if (/^\d+$/u.test(text)) return { kind: 'absolute', value: Number(text) };
  if (/^(\d{1,2}|100)%$/u.test(text)) return { kind: 'percent', value: Number(text.slice(0, -1)) };
  return undefined;
}

export function isDepthOverThreshold(row: Pick<QueueRow, 'depth' | 'maxDepth'>, threshold: DepthThreshold): boolean {
  if (row.depth === undefined || threshold.value === 0) return false;
  if (threshold.kind === 'absolute') return row.depth > threshold.value;
  return row.maxDepth !== undefined && row.depth > (row.maxDepth * threshold.value) / 100;
}
