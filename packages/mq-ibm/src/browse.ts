/** Browsing with a cursor (spec 05 §3). Messages are never removed: the queue is opened with MQOO_BROWSE only. */
import { decodeMessageText } from '@mqx/codepages';
import {
  compileTextCriterion,
  keyOf,
  matchesMqmd,
  MQFMT_STRING,
  parsePutTime,
  previewText,
  type BrowseChunk,
  type MessageExtras,
  type BrowseRequest,
  type MessageBody,
  type MessageKey,
  type MessagePosition,
  type MessageSummary,
} from '@mqx/mq-core';
import { descriptorText } from './descriptor-text.ts';
import { flagNames, REPORT_GROUPS } from './flags.ts';
import { close, get, isIbmMqError, MQC, mq, open, type HConn, type HObj } from './mqi.ts';

/** Enough for the preview. Longer messages come truncated, with their full length. */
const SUMMARY_BYTES = 1024;
/** First read when the whole text is needed: most messages fit, so one call is enough. */
const TEXT_BYTES = 64 * 1024;
/** A chunk also ends after this time, so cancelling stays quick with large messages (NFR-010). */
const CHUNK_MS = 250;

const BASE_OPTIONS = MQC.MQGMO_NO_WAIT | MQC.MQGMO_FAIL_IF_QUIESCING | MQC.MQGMO_ACCEPT_TRUNCATED_MSG;

/** Refuses a model queue (MQO-025): opening it creates a dynamic queue, which may go again with the messages put on it. */
export function openQueue(hConn: HConn, name: string, options: number): HObj {
  const od = new mq.MQOD();
  od.ObjectName = name;
  const hObj = open(hConn, od, options | MQC.MQOO_FAIL_IF_QUIESCING);
  if (od.ObjectName.trim() === name.trim()) return hObj;
  try {
    close(hObj, MQC.MQCO_DELETE); // new, so empty: never a purge
  } catch {
    // What follows matters more.
  }
  throw new Error(`${name} is a model queue, which holds no messages`);
}

export const openForBrowse = (hConn: HConn, queue: string): HObj => openQueue(hConn, queue, MQC.MQOO_BROWSE);

const NO_MESSAGE = new Set<number>([MQC.MQRC_NO_MSG_AVAILABLE, MQC.MQRC_NO_MSG_UNDER_CURSOR]);

interface Read {
  md: mq.MQMD;
  /** Hexadecimal; undefined when the queue manager gave none. */
  token: string | undefined;
  /** Full length of the message; the buffer may hold less. */
  length: number;
}

const HOW_PROPERTIES = MQC.MQGMO_NO_PROPERTIES | MQC.MQGMO_PROPERTIES_FORCE_MQRFH2;

/** Makes a read find this message, and no other one with the same IDs (MSG-012). */
export function matchKey(md: mq.MQMD, gmo: mq.MQGMO, { msgId, correlId, token }: MessageKey): void {
  md.MsgId = Buffer.from(msgId, 'hex');
  md.CorrelId = Buffer.from(correlId, 'hex');
  gmo.MatchOptions = MQC.MQMO_MATCH_MSG_ID | MQC.MQMO_MATCH_CORREL_ID;
  if (token === undefined) return;
  gmo.MsgToken = Buffer.from(token, 'hex');
  gmo.MatchOptions |= MQC.MQMO_MATCH_MSG_TOKEN;
}

/**
 * One browse call; undefined when there is no such message. Unless `options` asks for the properties they are left
 * out, so the body and format are what the application put, whatever the queue's PROPCTL.
 */
export function browse(hObj: HObj, options: number, buffer: Buffer, key?: MessageKey): Read | undefined {
  const md = new mq.MQMD();
  const gmo = new mq.MQGMO();
  gmo.Options = BASE_OPTIONS | options | (options & HOW_PROPERTIES ? 0 : MQC.MQGMO_NO_PROPERTIES);
  gmo.MatchOptions = MQC.MQMO_NONE;
  if (key) matchKey(md, gmo, key);
  try {
    const { length } = get(hObj, md, gmo, buffer);
    return { md, token: gmo.MsgToken.some((byte) => byte !== 0) ? gmo.MsgToken.toString('hex') : undefined, length };
  } catch (e) {
    if (isIbmMqError(e) && NO_MESSAGE.has(e.mqrc)) return undefined;
    throw e;
  }
}

export const formatOf = (md: mq.MQMD): string => String(md.Format).trim();
const isText = (md: mq.MQMD): boolean => formatOf(md) === MQFMT_STRING;

function textOf(md: mq.MQMD, data: Uint8Array, defaultCcsid: number): string {
  // MQCCSI_Q_MGR (0) and the negative special values stand for the queue manager's CCSID.
  return decodeMessageText(data, md.CodedCharSetId > 0 ? md.CodedCharSetId : defaultCcsid, md.Encoding);
}

/** Most messages have the same few values, and looking up a name takes a while. */
const names = new Map<string, string>();
function nameOf(prefixes: readonly string[], value: number): string {
  const key = `${prefixes.join()}/${value}`;
  let name = names.get(key);
  if (name === undefined) {
    name = prefixes.map((prefix) => mq.Lookup(prefix, value)).find((n) => n) ?? String(value);
    if (names.size < 1000) names.set(key, name);
  }
  return name;
}

function extrasOf(md: mq.MQMD, ccsid: number): Partial<MessageExtras> {
  const text = (value: unknown) => descriptorText(value, ccsid);
  return {
    persistent: md.Persistence === MQC.MQPER_PERSISTENT,
    expiry: md.Expiry,
    msgType: md.MsgType,
    backoutCount: md.BackoutCount,
    replyToQueue: text(md.ReplyToQ),
    replyToQueueManager: text(md.ReplyToQMgr),
    userId: text(md.UserIdentifier),
    putApplName: text(md.PutApplName),
    putApplType: nameOf(['MQAT'], md.PutApplType),
    ...(md.Feedback === MQC.MQFB_NONE ? {} : { feedback: nameOf(['MQFB', 'MQRC'], md.Feedback) }),
    ...(Number(md.Report) === 0 ? {} : { report: flagNames(md.Report, (v) => mq.Lookup('MQRO', v), REPORT_GROUPS) }),
  };
}

export class BrowseCursor {
  readonly queue: string;
  private readonly text: RegExp | undefined;
  private readonly bytes: Buffer | undefined;
  private readonly buffer: Buffer;
  private last: MessagePosition | undefined;
  private handle: { hConn: HConn; hObj: HObj } | undefined;
  private fromTop = true;
  private restarted = false;

  /** `seen`: IDs of the messages read so far, to notice that the MQ client reconnected: it says nothing, and the cursor begins again. */
  constructor(
    private readonly request: BrowseRequest,
    private readonly seen?: Set<string>,
  ) {
    this.queue = request.queue;
    this.last = request.after;
    this.text = compileTextCriterion(request.criteria.text);
    const { hex } = request.criteria;
    this.bytes = hex?.in === 'data' ? Buffer.from(hex.digits, 'hex') : undefined;
    this.buffer = Buffer.alloc(this.text || this.bytes ? TEXT_BYTES : SUMMARY_BYTES);
  }

  /** Opens the queue and goes to the last message read, if any. */
  open(hConn: HConn): HObj {
    const hObj = openForBrowse(hConn, this.queue);
    this.handle = { hConn, hObj };
    this.fromTop = true;
    if (this.last) {
      if (browse(hObj, MQC.MQGMO_BROWSE_FIRST, Buffer.alloc(0), this.last)) {
        this.fromTop = false;
      } else {
        this.last = undefined;
        this.restarted = true;
        this.seen?.clear();
      }
    }
    return hObj;
  }

  next(hConn: HConn, defaultCcsid: number, max: number): BrowseChunk {
    const { last } = this;
    try {
      return this.readChunk(hConn, defaultCcsid, max);
    } catch (e) {
      this.last = last; // what this chunk has read is lost with it: a second try (CON-060) must read it again
      throw e;
    }
  }

  private readChunk(hConn: HConn, defaultCcsid: number, max: number): BrowseChunk {
    // Another connection handle means the worker reconnected: the old queue handle is gone with it.
    let hObj = this.handle?.hConn === hConn ? this.handle.hObj : this.open(hConn);
    const chunk: BrowseChunk = { messages: [], browsed: 0, end: false, restarted: this.restarted };
    const stopAt = Date.now() + CHUNK_MS;
    /** The cursor was just put on the last message, so what comes next is right. */
    let sure = false;
    while (sure || (chunk.browsed < max && Date.now() < stopAt)) {
      const read = browse(hObj, this.fromTop ? MQC.MQGMO_BROWSE_FIRST : MQC.MQGMO_BROWSE_NEXT, this.buffer);
      if (!read) {
        chunk.end = true;
        break;
      }
      const ids = `${read.md.MsgId.toString('hex')}/${read.md.CorrelId.toString('hex')}`;
      if (!sure && this.seen?.has(ids)) {
        // The cursor began again, or this is another message with the same IDs: going back to the last message is right for both.
        this.close();
        hObj = this.open(hConn);
        if (this.restarted) Object.assign(chunk, { messages: [], restarted: true });
        sure = true;
        continue;
      }
      sure = false;
      this.seen?.add(ids);
      this.fromTop = false;
      chunk.browsed++;
      const summary = this.summarise(read, defaultCcsid);
      this.last = { index: summary.index, ...keyOf(summary) };
      if (matchesMqmd(summary, this.request.criteria) && this.matchesBody(hObj, read, defaultCcsid)) chunk.messages.push(summary);
    }
    this.restarted = false;
    if (this.last) chunk.last = this.last;
    return chunk;
  }

  private summarise({ md, token, length }: Read, defaultCcsid: number): MessageSummary {
    const putTime = parsePutTime(md.PutDate, md.PutTime);
    return {
      index: (this.last?.index ?? 0) + 1,
      msgId: md.MsgId.toString('hex'),
      correlId: md.CorrelId.toString('hex'),
      ...(token === undefined ? {} : { token }),
      groupId: md.GroupId.toString('hex'),
      ...(putTime === undefined ? {} : { putTime }),
      length,
      format: formatOf(md),
      priority: md.Priority,
      ccsid: md.CodedCharSetId,
      encoding: md.Encoding,
      sequence: md.MsgSeqNumber,
      ...extrasOf(md, defaultCcsid),
      ...(isText(md) ? { preview: previewText(textOf(md, this.buffer.subarray(0, Math.min(length, SUMMARY_BYTES)), defaultCcsid)) } : {}),
    };
  }

  private matchesBody(hObj: HObj, { md, length }: Read, defaultCcsid: number): boolean {
    const text = isText(md) ? this.text : undefined; // messages without text always pass it
    if (!text && !this.bytes) return true;
    let data: Buffer = this.buffer;
    if (length > data.length) {
      data = Buffer.alloc(length);
      if (!browse(hObj, MQC.MQGMO_BROWSE_MSG_UNDER_CURSOR, data)) return false; // consumed meanwhile
    }
    const body = data.subarray(0, length);
    return (!this.bytes || body.includes(this.bytes)) && (!text || text.test(textOf(md, body, defaultCcsid)));
  }

  close(): void {
    if (!this.handle) return;
    try {
      close(this.handle.hObj);
    } catch {
      // The connection is already gone, and the handle with it.
    }
    this.handle = undefined;
  }
}

/** Body of one message, at most `maxBytes` of it; null when it is no longer on the queue. */
export function readMessage(hConn: HConn, defaultCcsid: number, queue: string, key: MessageKey, maxBytes: number): MessageBody | null {
  const hObj = openForBrowse(hConn, queue);
  try {
    return readBody(hObj, defaultCcsid, key, maxBytes);
  } finally {
    close(hObj);
  }
}

/** The same on a queue that is already open for browsing. */
export function readBody(hObj: HObj, defaultCcsid: number, key: MessageKey, maxBytes: number): MessageBody | null {
  let buffer = Buffer.alloc(Math.min(TEXT_BYTES, maxBytes));
  const read = browse(hObj, MQC.MQGMO_BROWSE_FIRST, buffer, key);
  if (!read) return null;
  const wanted = Math.min(read.length, maxBytes);
  if (wanted > buffer.length) {
    buffer = Buffer.alloc(wanted);
    if (!browse(hObj, MQC.MQGMO_BROWSE_MSG_UNDER_CURSOR, buffer)) return null;
  }
  // A copy of exactly these bytes: sending a view across processes would copy its whole buffer.
  const data = new Uint8Array(buffer.subarray(0, wanted));
  return { data, length: read.length, ...(isText(read.md) ? { text: textOf(read.md, data, defaultCcsid) } : {}) };
}
