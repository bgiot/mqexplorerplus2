/** Changes to queues, channels and listeners (spec 04), and which objects each one applies to. */
import type { ChannelRow, ListenerRow, QueueRow } from './objects.ts';

export type QueueChange =
  | { type: 'get' | 'put'; inhibited: boolean }
  /** Removes all messages at once; fails when the queue is in use. */
  | { type: 'truncate' };

export type ChannelStopMode = 'quiesce' | 'force' | 'terminate';

export type ChannelChange =
  | { type: 'start' }
  /** `inactive`: the channel can be started again by a trigger or its partner, instead of staying stopped. */
  | { type: 'stop'; mode: ChannelStopMode; inactive: boolean }
  | { type: 'reset'; sequenceNumber: number }
  | { type: 'resolve'; action: 'commit' | 'backout' };

export type ListenerChange = { type: 'start' } | { type: 'stop' };

/** Highest message sequence number MQ accepts in RESET CHANNEL. */
export const MAX_SEQUENCE_NUMBER = 999_999_999;

/** What one step of emptying a queue did. */
export interface EmptyProgress {
  deleted: number;
  /** False when there may be more messages. */
  empty: boolean;
}

const isLocal = (q: QueueRow): boolean => q.type === 'local' || q.type === 'transmission';

export function canChangeQueue(q: QueueRow, change: QueueChange['type']): boolean {
  if (q.deleted || q.type === undefined || q.type === 'unknown') return false;
  if (change === 'truncate') return isLocal(q);
  return change === 'put' || q.type !== 'remote'; // nothing is read from a remote queue definition
}

/** Reading a model queue would create a new queue, and a remote one cannot be read. An alias empties its target. */
export function canEmptyQueue(q: QueueRow): boolean {
  return !q.deleted && (isLocal(q) || q.type === 'alias');
}

/** EXP-045. */
export function canChangeChannel(c: ChannelRow, change: ChannelChange['type']): boolean {
  if (c.deleted || c.type === undefined || c.type === 'unknown' || c.type === 'client-connection') return false;
  switch (change) {
    case 'start':
    case 'stop':
      return true;
    case 'reset':
      return c.type !== 'amqp' && c.type !== 'mqtt' && c.type !== 'server-connection';
    case 'resolve':
      return c.type === 'sender' || c.type === 'server' || c.type === 'cluster-sender';
  }
}

export function canChangeListener(l: ListenerRow): boolean {
  return !l.deleted;
}
