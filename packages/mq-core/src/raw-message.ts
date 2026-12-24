/** Whole messages as they are, for dumps (spec 06), and the sessions that read and write them. */
import type { MessageKey } from './messages.ts';

/**
 * MQMD version 2. Text fields are bytes of their full length, so nothing is lost on the way through a file.
 * A field that is absent has its default value.
 */
export interface MessageDescriptor {
  report?: number;
  msgType?: number;
  expiry?: number;
  feedback?: number;
  encoding?: number;
  ccsid?: number;
  format?: Uint8Array;
  priority?: number;
  persistence?: number;
  msgId?: Uint8Array;
  correlId?: Uint8Array;
  backoutCount?: number;
  replyToQ?: Uint8Array;
  replyToQMgr?: Uint8Array;
  userId?: Uint8Array;
  accountingToken?: Uint8Array;
  applIdentityData?: Uint8Array;
  putApplType?: number;
  putApplName?: Uint8Array;
  putDate?: Uint8Array;
  putTime?: Uint8Array;
  applOriginData?: Uint8Array;
  groupId?: Uint8Array;
  msgSeqNumber?: number;
  offset?: number;
  msgFlags?: number;
  originalLength?: number;
}

export interface RawMessage {
  md: MessageDescriptor;
  body: Uint8Array;
}

/** Only messages with these IDs (DMP-033). 48 hexadecimal digits each. */
export interface UnloadFilter {
  correlId?: string | undefined;
  groupId?: string | undefined;
}

export interface UnloadRequest {
  queue: string;
  /** Only these messages; absent: all of them. */
  keys?: readonly MessageKey[] | undefined;
  /** Used when there are no keys. */
  filter?: UnloadFilter | undefined;
  /** Whether `remove` will be used: it needs the authority to get messages (MQO-057). */
  remove: boolean;
  /** Removals become definitive with `commit` only. */
  transaction: boolean;
  /** Has the queue manager convert each message (DMP-031). */
  convert?: { ccsid: number; encoding: number } | undefined;
}

/** Reads messages over a connection of its own, so it never shares a unit of work with other actions (ARC-011). */
export interface UnloadSession {
  /** The next message, which stays on the queue; undefined after the last one. */
  read(): (RawMessage & { converted: boolean }) | undefined;
  /** Removes the message that was just read. False when another program took it meanwhile. */
  remove(): boolean;
  commit(): void;
  /** Ends the connection; removals without a commit are undone. */
  close(): void;
}

/** Where the MQMD fields about the origin of a message come from (DMP-041). */
export type LoadContext = 'all' | 'identity' | 'default' | 'none';

export interface LoadRequest {
  queue: string;
  context: LoadContext;
  /** Messages appear on the queue with `commit` only. */
  transaction: boolean;
}

export interface LoadSession {
  put(message: RawMessage): void;
  commit(): void;
  /** Ends the connection; messages put without a commit are undone. */
  close(): void;
}
