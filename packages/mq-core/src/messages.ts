/** Messages of a queue (spec 05). Lists carry summaries only; bodies are read on demand (ARC-033). */

/** Finds a message again on its queue. Hexadecimal, 48 digits each. */
export interface MessageKey {
  msgId: string;
  correlId: string;
}

/** A place in the browse order: the message and its 1-based index. */
export interface MessagePosition extends MessageKey {
  index: number;
}

export interface MessageSummary extends MessagePosition {
  groupId: string;
  /** Milliseconds since 1970 (UTC); absent when the MQMD has no valid put date. */
  putTime?: number;
  length: number;
  format: string;
  priority: number;
  ccsid: number;
  encoding: number;
  /** MQMD MsgSeqNumber */
  sequence: number;
  /** Start of the text on one line; MQSTR messages only. */
  preview?: string;
}

/** Search criteria, combined with AND (MSG-024). */
export interface MessageCriteria {
  /** Regular expression, case-insensitive. Messages without text always pass. */
  text?: string | undefined;
  priority?: number | undefined;
  /** Put at or after, milliseconds since 1970. */
  from?: number | undefined;
  /** Put before, milliseconds since 1970. */
  before?: number | undefined;
}

export interface BrowseRequest {
  queue: string;
  criteria: MessageCriteria;
  /** Continue after this message (MSG-022). */
  after?: MessagePosition | undefined;
}

export interface BrowseChunk {
  /** Messages that match the criteria. */
  messages: MessageSummary[];
  /** Messages read, matching or not (MSG-021). */
  browsed: number;
  /** Last message read, to continue from. */
  last?: MessagePosition;
  /** No more messages on the queue. */
  end: boolean;
  /** The message to continue after is gone, so this chunk starts at the top again (MSG-022). */
  restarted: boolean;
}

export interface MessageBody {
  /** Whole body, or its first part when the message is longer than asked for. */
  data: Uint8Array;
  length: number;
  /** MQSTR messages only (MSG-030). */
  text?: string;
}

/** Text messages to put, in this order (MSG-061 to MSG-064). */
export interface PutRequest {
  queue: string;
  texts: string[];
  /** 0 to 9 */
  priority: number;
  /** The texts are written in this character set. */
  ccsid: number;
  /** 48 hexadecimal digits */
  correlId?: string | undefined;
}

export const MQFMT_STRING = 'MQSTR';

/** MQMD PutDate `YYYYMMDD` and PutTime `HHMMSSTH`, both GMT. */
export function parsePutTime(date: string, time: string): number | undefined {
  const d = /^(\d{4})(\d\d)(\d\d)$/u.exec(date.trim());
  const t = /^(\d\d)(\d\d)(\d\d)(\d\d)$/u.exec(time.trim());
  if (!d || !t) return undefined;
  return Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]), Number(t[3]), Number(t[4]) * 10);
}

const PREVIEW_LENGTH = 200;

export function previewText(text: string): string {
  return text.slice(0, PREVIEW_LENGTH * 2).replace(/[\r\n]+/gu, '').slice(0, PREVIEW_LENGTH);
}

/** Throws a SyntaxError for an invalid expression. */
export function compileTextCriterion(text: string | undefined): RegExp | undefined {
  return text ? new RegExp(text, 'i') : undefined;
}

/** The criteria that need no message text. An unknown put time never excludes a message. */
export function matchesMqmd(message: Pick<MessageSummary, 'priority' | 'putTime'>, c: MessageCriteria): boolean {
  if (c.priority !== undefined && message.priority !== c.priority) return false;
  if (message.putTime === undefined) return true;
  return (c.from === undefined || message.putTime >= c.from) && (c.before === undefined || message.putTime < c.before);
}
