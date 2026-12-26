/** Message descriptor and message properties of one message (MSG-036). */
import type { DescriptorField, MessageKey, MessageProperties } from '@mqx/mq-core';
import { browse, formatOf, openForBrowse } from './browse.ts';
import { descriptorText } from './descriptor-text.ts';
import { flagNames, REPORT_GROUPS } from './flags.ts';
import { close, MQC, mq, type HConn } from './mqi.ts';
import { readHeaders } from './rfh2.ts';

/** Enough for nearly all headers; the body after them is not needed. */
const HEADER_BYTES = 64 * 1024;

const ENCODINGS = new Map([
  [546, 'little-endian, IEEE'],
  [273, 'big-endian, IEEE'],
  [785, 'big-endian, z/OS'],
]);

function describe(md: mq.MQMD, ccsid: number): DescriptorField[] {
  const field = (name: string, value: unknown, meaning?: string | null): DescriptorField => {
    const text = Buffer.isBuffer(value) ? value.toString('hex').toUpperCase() : String(value ?? '').trimEnd();
    return { name, value: text, ...(meaning ? { meaning } : {}) };
  };
  const text = (name: string, raw: unknown, meaning?: string) => field(name, descriptorText(raw, ccsid), meaning);
  const named = (name: string, prefix: string, value: number) => field(name, value, mq.Lookup(prefix, value));
  return [
    { ...field('Message ID', md.MsgId), isId: true },
    { ...field('Correlation ID', md.CorrelId), isId: true },
    named('Message type', 'MQMT', md.MsgType),
    field('Format', formatOf(md)),
    field('CCSID', md.CodedCharSetId),
    field('Encoding', md.Encoding, ENCODINGS.get(md.Encoding)),
    field('Priority', md.Priority),
    named('Persistence', 'MQPER', md.Persistence),
    field('Expiry', md.Expiry, md.Expiry === MQC.MQEI_UNLIMITED ? 'never' : `${md.Expiry / 10} seconds left`),
    text('Reply-to queue', md.ReplyToQ),
    text('Reply-to queue manager', md.ReplyToQMgr),
    field('Report', md.Report, flagNames(md.Report, (v) => mq.Lookup('MQRO', v), REPORT_GROUPS)),
    field('Feedback', md.Feedback, mq.Lookup('MQFB', md.Feedback) || mq.Lookup('MQRC', md.Feedback)),
    field('Backout count', md.BackoutCount),
    text('Put date', md.PutDate, 'UTC'),
    text('Put time', md.PutTime, 'UTC'),
    named('Put application type', 'MQAT', md.PutApplType),
    text('Put application', md.PutApplName),
    text('User', md.UserIdentifier),
    field('Accounting token', md.AccountingToken),
    text('Application identity', md.ApplIdentityData),
    text('Application origin', md.ApplOriginData),
    { ...field('Group ID', md.GroupId), isId: true },
    field('Sequence number', md.MsgSeqNumber),
    field('Offset', md.Offset),
    field('Message flags', md.MsgFlags, flagNames(md.MsgFlags, (v) => mq.Lookup('MQMF', v))),
    field('Original length', md.OriginalLength, md.OriginalLength === MQC.MQOL_UNDEFINED ? 'not a segment' : undefined),
  ];
}

/** Null when the message is no longer on the queue. */
export function readProperties(hConn: HConn, defaultCcsid: number, queue: string, key: MessageKey): MessageProperties | null {
  const hObj = openForBrowse(hConn, queue);
  try {
    // Without properties, the MQMD describes the body and not the header the properties come in.
    const message = browse(hObj, MQC.MQGMO_BROWSE_FIRST, Buffer.alloc(0), key);
    if (!message) return null;
    for (let size = HEADER_BYTES; ; ) {
      const buffer = Buffer.alloc(size);
      const read = browse(hObj, MQC.MQGMO_BROWSE_MSG_UNDER_CURSOR | MQC.MQGMO_PROPERTIES_FORCE_MQRFH2, buffer);
      if (!read) return null;
      const { md, length } = read;
      const ccsid = md.CodedCharSetId > 0 ? md.CodedCharSetId : defaultCcsid;
      const { properties, needed } = readHeaders(buffer.subarray(0, Math.min(length, size)), { format: formatOf(md), ccsid, encoding: md.Encoding });
      if (needed === undefined || size >= length) return { descriptor: describe(message.md, defaultCcsid), properties };
      size = Math.min(length, Math.max(needed, size * 2));
    }
  } finally {
    close(hObj);
  }
}
