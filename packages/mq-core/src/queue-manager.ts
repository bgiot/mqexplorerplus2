import type { ObjectNameFilter } from './filter.ts';
import type { QueueManagerInfo } from './connection.ts';

/**
 * One open connection to a queue manager, owned by an MQ worker (ARC-010).
 * Grows milestone by milestone towards the interface in spec 02 §4.2; M0 has connect and name lists.
 */
export interface QueueManagerConnection {
  readonly info: QueueManagerInfo;
  listQueueNames(filter: ObjectNameFilter): Promise<string[]>;
  listChannelNames(filter: ObjectNameFilter): Promise<string[]>;
  listListenerNames(filter: ObjectNameFilter): Promise<string[]>;
  disconnect(): Promise<void>;
}
