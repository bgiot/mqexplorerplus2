/** Reading and writing whole messages for dumps (spec 06 §2, §3). The caller connects; closing disconnects. */
import type { LoadContext, LoadRequest, LoadSession, MessageDescriptor, MessageKey, UnloadFilter, UnloadRequest, UnloadSession } from '@mqx/mq-core';
import { openQueue } from './browse.ts';
import { descriptorBytes } from './descriptor-text.ts';
import { isGone } from './message-actions.ts';
import { back, close, commit, disconnect, get, getGrowing, isIbmMqError, MQC, mq, put, type HConn, type HObj } from './mqi.ts';

const FIRST_BYTES = 64 * 1024;
/** Room for the longest message after conversion. */
const MAX_BYTES = 256 * 1024 * 1024;

/** The message fits in the buffer, but not after its conversion. */
const TOO_BIG = new Set<number>([MQC.MQRC_CONVERTED_MSG_TOO_BIG, MQC.MQRC_CONVERTED_STRING_TOO_BIG]);

/** Never throws: what matters has been committed, and the rest must be undone anyway. */
function end(hConn: HConn, hObj: HObj): void {
  // MQDISC would commit what is still open.
  for (const step of [() => back(hConn), () => close(hObj), () => disconnect(hConn)]) {
    try {
      step();
    } catch {
      // The connection is gone: the queue manager undoes what was not committed.
    }
  }
}

function toDescriptor(md: mq.MQMD): MessageDescriptor {
  return {
    report: Number(md.Report),
    msgType: md.MsgType,
    expiry: md.Expiry,
    feedback: md.Feedback,
    encoding: md.Encoding,
    ccsid: md.CodedCharSetId,
    format: descriptorBytes(md.Format, 8),
    priority: md.Priority,
    persistence: md.Persistence,
    msgId: md.MsgId,
    correlId: md.CorrelId,
    backoutCount: md.BackoutCount,
    replyToQ: descriptorBytes(md.ReplyToQ, 48),
    replyToQMgr: descriptorBytes(md.ReplyToQMgr, 48),
    userId: descriptorBytes(md.UserIdentifier, 12),
    accountingToken: md.AccountingToken,
    applIdentityData: descriptorBytes(md.ApplIdentityData, 32),
    putApplType: md.PutApplType,
    putApplName: descriptorBytes(md.PutApplName, 28),
    putDate: descriptorBytes(md.PutDate, 8),
    putTime: descriptorBytes(md.PutTime, 8),
    applOriginData: descriptorBytes(md.ApplOriginData, 4),
    groupId: md.GroupId,
    msgSeqNumber: md.MsgSeqNumber,
    offset: md.Offset,
    msgFlags: Number(md.MsgFlags),
    originalLength: md.OriginalLength,
  };
}

const MQMD_FIELDS = {
  report: 'Report',
  msgType: 'MsgType',
  expiry: 'Expiry',
  feedback: 'Feedback',
  encoding: 'Encoding',
  ccsid: 'CodedCharSetId',
  format: 'Format',
  priority: 'Priority',
  persistence: 'Persistence',
  msgId: 'MsgId',
  correlId: 'CorrelId',
  backoutCount: 'BackoutCount',
  replyToQ: 'ReplyToQ',
  replyToQMgr: 'ReplyToQMgr',
  userId: 'UserIdentifier',
  accountingToken: 'AccountingToken',
  applIdentityData: 'ApplIdentityData',
  putApplType: 'PutApplType',
  putApplName: 'PutApplName',
  putDate: 'PutDate',
  putTime: 'PutTime',
  applOriginData: 'ApplOriginData',
  groupId: 'GroupId',
  msgSeqNumber: 'MsgSeqNumber',
  offset: 'Offset',
  msgFlags: 'MsgFlags',
  originalLength: 'OriginalLength',
} as const satisfies Record<keyof MessageDescriptor, keyof mq.MQMD>;

function toMqmd(descriptor: MessageDescriptor): mq.MQMD {
  // `ibmmq` copies text fields byte by byte, so bytes work as well as text.
  const values = Object.entries(descriptor).map(([field, value]) => [
    MQMD_FIELDS[field as keyof MessageDescriptor],
    value instanceof Uint8Array ? Buffer.from(value) : value,
  ]);
  return Object.assign(new mq.MQMD(), Object.fromEntries(values));
}

/** What to read, in order. Messages with the same IDs are found one after the other when no token tells them apart. */
function* positions(keys: readonly MessageKey[] | undefined): Generator<{ key?: MessageKey; from: number }> {
  if (!keys) {
    for (;;) yield { from: MQC.MQGMO_BROWSE_NEXT };
  }
  const counts = new Map<string, { key: MessageKey; count: number }>();
  for (const key of keys) {
    const id = `${key.msgId}/${key.correlId}/${key.token ?? ''}`;
    const known = counts.get(id);
    if (known) known.count++;
    else counts.set(id, { key, count: 1 });
  }
  for (const { key, count } of counts.values()) {
    for (let i = 0; i < count; i++) yield { key, from: i === 0 ? MQC.MQGMO_BROWSE_FIRST : MQC.MQGMO_BROWSE_NEXT };
  }
}

const MATCH = { msgId: MQC.MQMO_MATCH_MSG_ID, correlId: MQC.MQMO_MATCH_CORREL_ID, groupId: MQC.MQMO_MATCH_GROUP_ID };
const ID_FIELDS = { msgId: 'MsgId', correlId: 'CorrelId', groupId: 'GroupId' } as const;

export function openUnload(hConn: HConn, request: UnloadRequest): UnloadSession {
  const hObj = openQueue(hConn, request.queue, MQC.MQOO_BROWSE | (request.remove ? MQC.MQOO_INPUT_SHARED : 0));
  const wanted = positions(request.keys);
  const { convert, filter = {} } = request;

  const browse = (from: number, size: number, ids: Partial<MessageKey> & UnloadFilter = {}) => {
    const wantedIds = (['msgId', 'correlId', 'groupId'] as const).flatMap((id) => (ids[id] === undefined ? [] : [{ id, value: ids[id] }]));
    return getGrowing(
      hObj,
      () => {
        const md = new mq.MQMD();
        for (const { id, value } of wantedIds) md[ID_FIELDS[id]] = Buffer.from(value, 'hex');
        if (convert) {
          md.CodedCharSetId = convert.ccsid;
          md.Encoding = convert.encoding;
        }
        return md;
      },
      () => {
        const gmo = new mq.MQGMO();
        // Properties travel in an MQRFH2 header, as in dmpmqmsg, whatever the queue's PROPCTL says.
        gmo.Options = MQC.MQGMO_NO_WAIT | MQC.MQGMO_NO_SYNCPOINT | MQC.MQGMO_FAIL_IF_QUIESCING | MQC.MQGMO_PROPERTIES_FORCE_MQRFH2 | from;
        if (convert) gmo.Options |= MQC.MQGMO_CONVERT;
        gmo.MatchOptions = wantedIds.reduce((options, { id }) => options | MATCH[id], MQC.MQMO_NONE);
        if (ids.token !== undefined) {
          gmo.MsgToken = Buffer.from(ids.token, 'hex');
          gmo.MatchOptions |= MQC.MQMO_MATCH_MSG_TOKEN;
        }
        return gmo;
      },
      size,
    );
  };

  return {
    read: () => {
      // Not for...of: leaving that loop would end the generator.
      for (let next = wanted.next(); !next.done; next = wanted.next()) {
        const { key, from } = next.value;
        try {
          let found = browse(from, FIRST_BYTES, key ?? filter);
          for (let size = FIRST_BYTES; found.warning && TOO_BIG.has(found.warning.mqrc) && size < MAX_BYTES; ) {
            size = Math.min(size * 4, MAX_BYTES);
            found = browse(MQC.MQGMO_BROWSE_MSG_UNDER_CURSOR, size);
          }
          return { md: toDescriptor(found.md), body: found.data, converted: found.warning === undefined };
        } catch (e) {
          if (!isGone(e)) throw e;
          if (!key) return undefined;
        }
      }
      return undefined;
    },
    remove: () => {
      const gmo = new mq.MQGMO();
      // The body is in the file already: accepting a truncated message removes it without transferring it again.
      gmo.Options =
        MQC.MQGMO_NO_WAIT | MQC.MQGMO_FAIL_IF_QUIESCING | MQC.MQGMO_MSG_UNDER_CURSOR | MQC.MQGMO_ACCEPT_TRUNCATED_MSG | MQC.MQGMO_NO_PROPERTIES;
      gmo.Options |= request.transaction ? MQC.MQGMO_SYNCPOINT : MQC.MQGMO_NO_SYNCPOINT;
      gmo.MatchOptions = MQC.MQMO_NONE;
      try {
        get(hObj, new mq.MQMD(), gmo, Buffer.alloc(0));
        return true;
      } catch (e) {
        if (isGone(e) || (isIbmMqError(e) && e.mqrc === MQC.MQRC_NO_MSG_UNDER_CURSOR)) return false;
        throw e;
      }
    },
    commit: () => commit(hConn),
    close: () => end(hConn, hObj),
  };
}

const CONTEXTS: Record<LoadContext, { open: number; put: number }> = {
  all: { open: MQC.MQOO_SET_ALL_CONTEXT, put: MQC.MQPMO_SET_ALL_CONTEXT },
  identity: { open: MQC.MQOO_SET_IDENTITY_CONTEXT, put: MQC.MQPMO_SET_IDENTITY_CONTEXT },
  default: { open: 0, put: 0 },
  none: { open: 0, put: MQC.MQPMO_NO_CONTEXT },
};

export function openLoad(hConn: HConn, request: LoadRequest): LoadSession {
  const context = CONTEXTS[request.context];
  const hObj = openQueue(hConn, request.queue, MQC.MQOO_OUTPUT | context.open);
  return {
    put: ({ md, body }) => {
      const pmo = new mq.MQPMO();
      pmo.Options = context.put | MQC.MQPMO_FAIL_IF_QUIESCING | (request.transaction ? MQC.MQPMO_SYNCPOINT : MQC.MQPMO_NO_SYNCPOINT);
      put(hObj, toMqmd(md), pmo, Buffer.from(body.buffer, body.byteOffset, body.byteLength));
    },
    commit: () => commit(hConn),
    close: () => end(hConn, hObj),
  };
}
