/** Putting, deleting and forwarding messages (spec 05 §5, §7), and reading many bodies for the export. */
import { encode } from '@mqx/codepages';
import { MQFMT_STRING, type CopyKey, type MessageBody, type MessageKey, type Persistence, type PutRequest, type PutType } from '@mqx/mq-core';
import { openForBrowse, readBody } from './browse.ts';
import { back, close, commit, get, getGrowing, isIbmMqError, MQC, mq, open, put, type HConn, type HObj } from './mqi.ts';
import { HEADER_CCSID, propertiesHeader } from './rfh2.ts';

export function openQueue(hConn: HConn, name: string, options: number): HObj {
  const od = new mq.MQOD();
  od.ObjectName = name;
  return open(hConn, od, options | MQC.MQOO_FAIL_IF_QUIESCING);
}

/** Runs `op` with the open queue and closes it, without hiding the error of `op` behind one of the close. */
function withQueue<T>(hObj: HObj, op: (hObj: HObj) => T): T {
  let result: T;
  try {
    result = op(hObj);
  } catch (e) {
    try {
      close(hObj);
    } catch {
      // The first error says what went wrong.
    }
    throw e;
  }
  close(hObj);
  return result;
}

function matching(key: MessageKey): mq.MQMD {
  const md = new mq.MQMD();
  md.MsgId = Buffer.from(key.msgId, 'hex');
  md.CorrelId = Buffer.from(key.correlId, 'hex');
  return md;
}

export const isGone = (e: unknown): boolean => isIbmMqError(e) && e.mqrc === MQC.MQRC_NO_MSG_AVAILABLE;

const PERSISTENCE: Record<Persistence, number> = {
  queue: MQC.MQPER_PERSISTENCE_AS_Q_DEF,
  persistent: MQC.MQPER_PERSISTENT,
  notPersistent: MQC.MQPER_NOT_PERSISTENT,
};
const TYPE: Record<PutType, number> = { datagram: MQC.MQMT_DATAGRAM, request: MQC.MQMT_REQUEST, reply: MQC.MQMT_REPLY, report: MQC.MQMT_REPORT };
/** `encode` writes UTF-16 little-endian; other text does not depend on the encoding. */
const ENCODING = MQC.MQENC_INTEGER_REVERSED | MQC.MQENC_DECIMAL_REVERSED | MQC.MQENC_FLOAT_IEEE_REVERSED;

const formatOf = (request: PutRequest): string => request.format ?? (request.data ? '' : MQFMT_STRING);

/** Bodies of the messages, texts in the CCSID of the request. Throws before anything is put when a character does not fit. */
export function toBodies(request: PutRequest): Buffer[] {
  const { data, properties, ccsid } = request;
  const bodies = data ? [Buffer.from(data.buffer, data.byteOffset, data.byteLength)] : request.texts.map((text) => Buffer.from(encode(text, ccsid)));
  if (!properties?.length) return bodies;
  const header = propertiesHeader(properties, formatOf(request), ccsid, ENCODING);
  return bodies.map((body) => Buffer.concat([header, body]));
}

/** `onPut` runs after each message, so the caller knows how many are on the queue when one fails. */
export function putMessages(hConn: HConn, request: PutRequest, bodies: readonly Buffer[], onOpen: () => void, onPut: () => void): void {
  withQueue(openQueue(hConn, request.queue, MQC.MQOO_OUTPUT), (hObj) => {
    onOpen();
    for (const body of bodies) {
      const md = new mq.MQMD();
      // With properties the MQMD describes their header, and the header describes the body.
      const withHeader = Boolean(request.properties?.length);
      md.Format = (withHeader ? MQC.MQFMT_RF_HEADER_2 : formatOf(request)) as typeof md.Format;
      md.CodedCharSetId = withHeader ? HEADER_CCSID : request.ccsid;
      md.Encoding = ENCODING;
      md.Priority = request.priority;
      md.Persistence = PERSISTENCE[request.persistence ?? 'queue'];
      md.Expiry = request.expiry ?? MQC.MQEI_UNLIMITED;
      md.MsgType = TYPE[request.type ?? 'datagram'];
      if (request.replyToQueue) md.ReplyToQ = request.replyToQueue;
      if (request.replyToQueueManager) md.ReplyToQMgr = request.replyToQueueManager;
      if (request.correlId) md.CorrelId = Buffer.from(request.correlId, 'hex');
      const pmo = new mq.MQPMO();
      pmo.Options = MQC.MQPMO_NEW_MSG_ID | MQC.MQPMO_NO_SYNCPOINT | MQC.MQPMO_FAIL_IF_QUIESCING;
      put(hObj, md, pmo, body);
      onPut();
    }
  });
}

/** Number of messages removed. Those already gone are skipped. */
export function deleteMessages(hConn: HConn, queue: string, keys: readonly MessageKey[]): number {
  return withQueue(openQueue(hConn, queue, MQC.MQOO_INPUT_SHARED), (hObj) => {
    let count = 0;
    for (const key of keys) {
      const gmo = new mq.MQGMO();
      // The body is not needed: accepting a truncated message removes it without transferring it.
      gmo.Options = MQC.MQGMO_NO_WAIT | MQC.MQGMO_NO_SYNCPOINT | MQC.MQGMO_FAIL_IF_QUIESCING | MQC.MQGMO_ACCEPT_TRUNCATED_MSG | MQC.MQGMO_NO_PROPERTIES;
      gmo.MatchOptions = MQC.MQMO_MATCH_MSG_ID | MQC.MQMO_MATCH_CORREL_ID;
      try {
        get(hObj, matching(key), gmo, Buffer.alloc(0));
        count++;
      } catch (e) {
        if (!isGone(e)) throw e;
      }
    }
    return count;
  });
}

const FORWARD_BYTES = 64 * 1024;

/** Reads a message to forward: takes it from the queue in the unit of work, or browses it for a copy. */
function readToForward(source: HObj, key: CopyKey, copy: boolean): ReturnType<typeof getGrowing> {
  const read = (how: number) =>
    getGrowing(
      source,
      () => matching(key),
      () => {
        const gmo = new mq.MQGMO();
        // Properties travel in an MQRFH2 header, which the queue manager turns back into properties.
        gmo.Options = MQC.MQGMO_NO_WAIT | MQC.MQGMO_FAIL_IF_QUIESCING | MQC.MQGMO_PROPERTIES_FORCE_MQRFH2 | how;
        gmo.MatchOptions = MQC.MQMO_MATCH_MSG_ID | MQC.MQMO_MATCH_CORREL_ID;
        return gmo;
      },
      FORWARD_BYTES,
    );
  if (!copy) return read(MQC.MQGMO_SYNCPOINT);
  let message = read(MQC.MQGMO_NO_SYNCPOINT | MQC.MQGMO_BROWSE_FIRST);
  for (let i = 0; i < (key.nth ?? 0); i++) message = read(MQC.MQGMO_NO_SYNCPOINT | MQC.MQGMO_BROWSE_NEXT);
  return message;
}

/**
 * Moves or copies messages to another queue in one unit of work: all of them, or none. Returns how many; those
 * already gone are skipped. `onStep` tells how far it got: a commit cut off by a lost connection may have worked.
 */
export function forwardMessages(hConn: HConn, queue: string, keys: readonly CopyKey[], destination: string, copy: boolean, onStep: (step: 'started' | 'committing') => void): number {
  return withQueue(openQueue(hConn, queue, copy ? MQC.MQOO_BROWSE : MQC.MQOO_INPUT_SHARED), (source) =>
    withQueue(openQueue(hConn, destination, MQC.MQOO_OUTPUT), (target) => {
      onStep('started');
      let count = 0;
      try {
        for (const key of keys) {
          let message: ReturnType<typeof getGrowing>;
          try {
            message = readToForward(source, key, copy);
          } catch (e) {
            if (isGone(e)) continue;
            throw e;
          }
          const pmo = new mq.MQPMO();
          pmo.Options = MQC.MQPMO_SYNCPOINT | MQC.MQPMO_FAIL_IF_QUIESCING; // no NEW_MSG_ID: the IDs stay
          put(target, message.md, pmo, message.data);
          count++;
        }
        onStep('committing');
        commit(hConn);
      } catch (e) {
        try {
          back(hConn);
        } catch {
          // The connection is gone: the queue manager rolls back by itself.
        }
        throw e;
      }
      return count;
    }),
  );
}

/** Stops adding bodies to one answer after this much, so an export stays responsive and small in memory. */
const BODIES_BYTES = 8 * 1024 * 1024;
const BODIES_MS = 250;

/** Whole bodies of the first messages of `keys`, at least one; null for a message no longer on the queue. */
export function readBodies(hConn: HConn, defaultCcsid: number, queue: string, keys: readonly MessageKey[]): (MessageBody | null)[] {
  return withQueue(openForBrowse(hConn, queue), (hObj) => {
    const bodies: (MessageBody | null)[] = [];
    const stopAt = Date.now() + BODIES_MS;
    let bytes = 0;
    for (const key of keys) {
      const body = readBody(hObj, defaultCcsid, key, Number.MAX_SAFE_INTEGER);
      bodies.push(body);
      bytes += body?.length ?? 0;
      if (bytes >= BODIES_BYTES || Date.now() >= stopAt) break;
    }
    return bodies;
  });
}
