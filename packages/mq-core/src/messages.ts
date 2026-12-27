/** Messages of a queue (spec 05). Lists carry summaries only; bodies are read on demand (ARC-033). */

/** Finds a message again on its queue. In hexadecimal: 48 digits for each ID, 32 for the token. */
export interface MessageKey {
  msgId: string;
  correlId: string;
  /**
   * Given by the queue manager, so it also tells messages with the same IDs apart (MSG-012). It ends when the queue
   * manager restarts. Without it, the first message with these IDs is found.
   */
  token?: string | undefined;
}

/** Only the key of a message. */
export const keyOf = ({ msgId, correlId, token }: MessageKey): MessageKey => ({ msgId, correlId, ...(token === undefined ? {} : { token }) });

/** A place in the browse order: the message and its 1-based index. */
export interface MessagePosition extends MessageKey {
  index: number;
}

/** More fields of the MQMD, for the column chooser (MSG-011). What says nothing is left out. */
export interface MessageExtras {
  persistent: boolean;
  /** Tenths of a second left; -1: never. */
  expiry: number;
  backoutCount: number;
  replyToQueue: string;
  replyToQueueManager: string;
  userId: string;
  putApplName: string;
  /** Names of the MQ constants, or a number. */
  putApplType: string;
  feedback: string;
  report: string;
  /** MQMT_* */
  msgType: number;
}

export interface MessageSummary extends MessagePosition, Partial<MessageExtras> {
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

/** Bytes to find in an ID or in the body (MSG-028). */
export interface HexCriterion {
  in: 'msgId' | 'correlId' | 'groupId' | 'data';
  /** Hexadecimal digits in pairs, lower case. */
  digits: string;
}

/** What can only be checked with the whole message. */
export type BodyCriterion = { text: string } | { hex: string };

/** Search criteria, combined with AND (MSG-024). */
export interface MessageCriteria {
  /** Regular expression, case-insensitive. Messages without text always pass. */
  text?: string | undefined;
  hex?: HexCriterion | undefined;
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

/** One field of the MQMD. */
export interface DescriptorField {
  name: string;
  /** Identifiers in hexadecimal. */
  value: string;
  /** What the value stands for, such as the name of the MQ constant. */
  meaning?: string;
  /** An ID, which can be shown as characters too. */
  isId?: boolean;
}

/** A message property as it was found: any MQRFH2 type, or `null` for a property without value. */
export interface PropertyValue {
  /** Without the folder for `usr`, else `folder.name`. */
  name: string;
  type: string;
  value: string;
}

/** What the Properties tab shows (MSG-036). */
export interface MessageProperties {
  descriptor: DescriptorField[];
  properties: PropertyValue[];
}

export const PERSISTENCES = ['queue', 'persistent', 'notPersistent'] as const;
export type Persistence = (typeof PERSISTENCES)[number];
export const PUT_TYPES = ['datagram', 'request', 'reply', 'report'] as const;
export type PutType = (typeof PUT_TYPES)[number];

/** Types of MQRFH2 values: text, 32 and 64 bit whole numbers, decimal, and true/false as 1 and 0. */
export const PROPERTY_TYPES = ['string', 'i4', 'i8', 'r8', 'boolean'] as const;
export interface MessageProperty {
  name: string;
  type: (typeof PROPERTY_TYPES)[number];
  value: string;
}
/** Names JMS accepts, without those it keeps for itself (MSG-069). */
export const PROPERTY_NAME = /^(?!JMS)[A-Za-z_]\w*$/u;

/** What the messages of one put have in common (MSG-063, MSG-068). */
export interface PutOptions {
  /** 0 to 9 */
  priority: number;
  /** Texts are written in this character set; it only describes other data. */
  ccsid: number;
  /** 48 hexadecimal digits */
  correlId?: string | undefined;
  /** Default: MQSTR for texts, else blank. */
  format?: string | undefined;
  /** Default: as the queue says. */
  persistence?: Persistence | undefined;
  /** Tenths of a second; default: never. */
  expiry?: number | undefined;
  /** Default: datagram */
  type?: PutType | undefined;
  replyToQueue?: string | undefined;
  replyToQueueManager?: string | undefined;
  properties?: MessageProperty[] | undefined;
}

/** Messages to put, in this order: texts, or one body as it is. */
export interface PutRequest extends PutOptions {
  queue: string;
  texts: string[];
  data?: Uint8Array | undefined;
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

/** The digits of a hex criterion, typed with or without spaces; undefined when they are not whole bytes. */
export function readHexCriterion(text: string): string | undefined {
  const digits = text.replaceAll(/\s/gu, '').toLowerCase();
  return /^(?:[\da-f]{2})+$/u.test(digits) ? digits : undefined;
}

/** An ID typed by the user, with or without spaces, filled up with zeros as MQ does; undefined when it is not one. */
export function readId(text: string): string | undefined {
  const digits = text.replaceAll(/\s/gu, '').toLowerCase();
  return /^(?:[\da-f]{2}){1,24}$/u.test(digits) ? digits.padEnd(48, '0') : undefined;
}

/** Whether these bytes are in the others. Both in hexadecimal, lower case: half a byte is not a match. */
export function containsBytes(hex: string, digits: string): boolean {
  let at = hex.indexOf(digits);
  while (at % 2 === 1) at = hex.indexOf(digits, at + 1);
  return at !== -1;
}

/** The criteria that need no message body. An unknown put time never excludes a message. */
export function matchesMqmd(message: Pick<MessageSummary, 'priority' | 'putTime'> & Partial<Pick<MessageSummary, 'msgId' | 'correlId' | 'groupId'>>, c: MessageCriteria): boolean {
  if (c.hex && c.hex.in !== 'data' && !containsBytes(message[c.hex.in] ?? '', c.hex.digits)) return false;
  if (c.priority !== undefined && message.priority !== c.priority) return false;
  if (message.putTime === undefined) return true;
  return (c.from === undefined || message.putTime >= c.from) && (c.before === undefined || message.putTime < c.before);
}

/** Whether a value can be written with this type (MSG-069). True is 1, false is 0. */
export function isPropertyValue(type: MessageProperty['type'], value: string): boolean {
  if (type === 'string') return !/[^\P{Cc}\t\r\n]/u.test(value); // XML has no other control characters
  if (type === 'boolean') return value === '0' || value === '1';
  if (type === 'r8') return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/iu.test(value) && Number.isFinite(Number(value));
  if (!/^-?\d{1,19}$/u.test(value)) return false;
  return BigInt.asIntN(type === 'i4' ? 32 : 64, BigInt(value)) === BigInt(value);
}
