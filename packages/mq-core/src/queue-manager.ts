import type { ObjectNameFilter } from './filter.ts';
import type { QueueManagerInfo } from './connection.ts';
import type { ChannelRow, ListenerRow, QueueRow } from './objects.ts';

/**
 * One open connection to a queue manager, owned by an MQ worker (ARC-010).
 * Grows milestone by milestone towards the interface in spec 02 §4.2; so far connect, name lists and object details.
 */
export interface QueueManagerConnection {
  readonly info: QueueManagerInfo;
  listQueueNames(filter: ObjectNameFilter): Promise<string[]>;
  listChannelNames(filter: ObjectNameFilter): Promise<string[]>;
  listListenerNames(filter: ObjectNameFilter): Promise<string[]>;
  /**
   * Details of the named objects, one row per name in the same order. A problem with one object is reported
   * in its row (EXP-008); only a lost connection rejects.
   */
  describeQueues(names: readonly string[]): Promise<QueueRow[]>;
  describeChannels(names: readonly string[]): Promise<ChannelRow[]>;
  describeListeners(names: readonly string[]): Promise<ListenerRow[]>;
  disconnect(): Promise<void>;
}
