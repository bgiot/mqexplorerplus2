import type { ChannelChange, EmptyProgress, ListenerChange, QueueChange } from './admin.ts';
import type { ObjectNameFilter } from './filter.ts';
import type { QueueManagerInfo } from './connection.ts';
import type { BodyCriterion, BrowseChunk, BrowseRequest, MessageBody, MessageKey, MessageProperties, PutRequest } from './messages.ts';
import type { ChannelRow, ListenerRow, QueueRow } from './objects.ts';
import type { LoadRequest, LoadSession, UnloadRequest, UnloadSession } from './raw-message.ts';

/**
 * One open connection to a queue manager, owned by an MQ worker (ARC-010).
 * Grows milestone by milestone towards the interface in spec 02 §4.2.
 */
export interface QueueManagerConnection {
  readonly info: QueueManagerInfo;
  /** CCSID of the queue manager (MQO-001); undefined when it does not tell, for example without a command server. */
  readCcsid(): Promise<number | undefined>;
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
  /** Opens a queue for browsing and returns the id of the browse (MSG-020). Never removes messages. */
  startBrowse(request: BrowseRequest): Promise<number>;
  /** Reads on, over at most `max` messages. The browse ends by itself at the end of the queue. */
  browseNext(browseId: number, max: number): Promise<BrowseChunk>;
  stopBrowse(browseId: number): Promise<void>;
  /** One message with at most `maxBytes` of its body (MSG-035); null when it is no longer on the queue. */
  readMessage(queue: string, key: MessageKey, maxBytes: number): Promise<MessageBody | null>;
  /** Its MQMD and message properties (MSG-036); null when it is no longer on the queue. */
  readProperties(queue: string, key: MessageKey): Promise<MessageProperties | null>;
  /**
   * Whole bodies of the first of these messages, as many as fit in one answer but at least one (MSG-045);
   * null for a message that is no longer on the queue.
   */
  readBodies(queue: string, keys: readonly MessageKey[]): Promise<(MessageBody | null)[]>;
  /** Which of these messages have a text that matches (MSG-023). Messages without text always match. */
  matchBodies(queue: string, keys: readonly MessageKey[], criterion: BodyCriterion): Promise<(boolean | null)[]>;
  /**
   * Puts the messages one by one, without a unit of work. An error tells in its details, as `Put`, how many are
   * on the queue already.
   */
  putMessages(request: PutRequest): Promise<number>;
  /** Removes messages and returns how many; those already gone are skipped. */
  deleteMessages(queue: string, keys: readonly MessageKey[]): Promise<number>;
  /** Moves messages, or copies them (MSG-041), in one unit of work: all or none. Returns how many; those already gone are skipped. */
  forwardMessages(queue: string, keys: readonly MessageKey[], destination: string, copy?: boolean): Promise<number>;
  changeQueue(queue: string, change: QueueChange): Promise<void>;
  /** Deletes messages one by one for a short while. Call it again until the queue is empty. An error tells in its details, as `Deleted`, how many went before it. */
  emptyQueue(queue: string): Promise<EmptyProgress>;
  changeChannel(channel: string, change: ChannelChange): Promise<void>;
  changeListener(listener: string, change: ListenerChange): Promise<void>;
  /** Both open a second connection, which does not come back by itself when it is lost. */
  openUnload(request: UnloadRequest): Promise<UnloadSession>;
  openLoad(request: LoadRequest): Promise<LoadSession>;
  disconnect(): Promise<void>;
}
