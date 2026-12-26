/**
 * Thin, typed, synchronous wrappers over the `ibmmq` MQI calls used by the app.
 *
 * The MQ worker owns one connection per process (ARC-010), so blocking calls are fine there and keep
 * every MQ call on a connection serialised (MQO-055). `ibmmq` calls the optional callback synchronously
 * for its *Sync variants; capturing it lets us read MQ warnings (CC=1) instead of losing them in a throw.
 */
import { createRequire } from 'node:module';
import * as mq from 'ibmmq';

/**
 * `ibmmq` reads the texts of message descriptors as UTF-8 and trims them, which loses other bytes, and writes them one
 * byte per character. Reading them the same way keeps every byte but the padding: see `descriptor-text.ts`.
 */
const structures = createRequire(import.meta.url)('ibmmq/lib/mqibufs.js') as { bufReadString: (buffer: Buffer, length: number, offset: number) => string };
structures.bufReadString = (buffer, length, offset) => buffer.toString('latin1', offset, offset + length).replace(/ +$/u, '');

export { mq };
export const MQC = mq.MQC;

export type HConn = mq.MQQueueManager;
export type HObj = mq.MQObject;

export function isIbmMqError(e: unknown): e is mq.MQError {
  return e instanceof mq.MQError;
}

/** Reason name for an MQRC or MQRCCF code, or undefined when unknown (MQO-071). */
export function reasonName(reason: number): string | undefined {
  // Lookup returns an empty text for a code it does not know.
  return mq.Lookup('MQRC', reason) || mq.Lookup('MQRCCF', reason) || undefined;
}

export function connect(queueManager: string, cno: mq.MQCNO): HConn {
  let hConn: HConn | undefined;
  let error: mq.MQError | null = null;
  mq.ConnxSync(queueManager, cno, (err, qmgr) => {
    error = err;
    hConn = qmgr;
  });
  if (error) throw error;
  if (!hConn) throw new Error('MQCONNX returned no connection handle');
  return hConn;
}

export function disconnect(hConn: HConn): void {
  let error: mq.MQError | null = null;
  mq.DiscSync(hConn, (err) => {
    error = err;
  });
  if (error) throw error;
}

export function open(hConn: HConn, od: mq.MQOD, options: number): HObj {
  let hObj: HObj | undefined;
  let error: mq.MQError | null = null;
  mq.OpenSync(hConn, od, options, (err, obj) => {
    error = err;
    hObj = obj;
  });
  if (error) throw error;
  if (!hObj) throw new Error('MQOPEN returned no object handle');
  return hObj;
}

export function close(hObj: HObj, options: number = MQC.MQCO_NONE): void {
  let error: mq.MQError | null = null;
  mq.CloseSync(hObj, options, (err) => {
    error = err;
  });
  if (error) throw error;
}

export function put(hObj: HObj, md: mq.MQMD, pmo: mq.MQPMO, data: Buffer): void {
  let error: mq.MQError | null = null;
  mq.PutSync(hObj, md, pmo, data, (err) => {
    error = err;
  });
  if (error) throw error;
}

export function commit(hConn: HConn): void {
  let error: mq.MQError | null = null;
  mq.Cmit(hConn, (err) => {
    error = err;
  });
  if (error) throw error;
}

export function back(hConn: HConn): void {
  let error: mq.MQError | null = null;
  mq.Back(hConn, (err) => {
    error = err;
  });
  if (error) throw error;
}

export interface GetResult {
  /** Bytes of message data returned. */
  length: number;
  /** Set when MQGET completed with a warning (CC=1), for example a conversion problem. */
  warning?: mq.MQError;
}

/**
 * MQGET into `buffer`. Throws on failure (including 2033 and 2080 truncation, where `MQError` carries the
 * reason; for 2080 the needed size is in `md`/the returned length, see `getGrowing`).
 */
export function get(hObj: HObj, md: mq.MQMD, gmo: mq.MQGMO, buffer: Buffer): GetResult {
  let error: mq.MQError | null = null;
  let length = 0;
  mq.GetSync(hObj, md, gmo, buffer, (err, len) => {
    error = err;
    length = len;
  });
  const e = error as mq.MQError | null;
  if (e && e.mqcc === MQC.MQCC_WARNING && e.mqrc !== MQC.MQRC_TRUNCATED_MSG_FAILED) return { length, warning: e };
  if (e) {
    if (e.mqrc === MQC.MQRC_TRUNCATED_MSG_FAILED) throw new TruncatedMessageError(e, length);
    throw e;
  }
  return { length };
}

export class TruncatedMessageError extends Error {
  constructor(override readonly cause: mq.MQError, readonly dataLength: number) {
    super(`Message truncated: ${dataLength} bytes needed`);
    this.name = 'TruncatedMessageError';
  }
}

/**
 * MQGET that grows the buffer and retries on MQRC_TRUNCATED_MSG_FAILED (MQO-041).
 * The MQMD and GMO match fields are restored before the retry so the same message is read.
 */
export function getGrowing(
  hObj: HObj,
  makeMd: () => mq.MQMD,
  makeGmo: () => mq.MQGMO,
  initialSize: number,
): { data: Buffer; md: mq.MQMD; warning?: mq.MQError } {
  let size = initialSize;
  for (let attempt = 0; attempt < 4; attempt++) {
    const md = makeMd();
    const buffer = Buffer.alloc(size);
    try {
      const r = get(hObj, md, makeGmo(), buffer);
      return { data: buffer.subarray(0, r.length), md, ...(r.warning ? { warning: r.warning } : {}) };
    } catch (e) {
      if (!(e instanceof TruncatedMessageError)) throw e;
      size = Math.max(e.dataLength, size * 2);
    }
  }
  throw new Error('Message kept growing while reading it');
}

/** MQSET of one integer attribute of an open object. */
export function set(hObj: HObj, selector: number, value: number): void {
  let error: mq.MQError | null = null;
  mq.Set(hObj, [new mq.MQAttr(selector as mq.MQC_MQIA, value)], (err) => {
    error = err;
  });
  if (error) throw error;
}

/** MQINQ on an open object. Returns values in selector order. */
export function inquire(hObj: HObj, selectors: readonly number[]): (number | string)[] {
  const attrs = selectors.map((s) => new mq.MQAttr(s as mq.MQC_MQCA | mq.MQC_MQIA));
  let error: mq.MQError | null = null;
  mq.Inq(hObj, attrs, (err) => {
    error = err;
  });
  if (error) throw error;
  return attrs.map((a) => a.value);
}
