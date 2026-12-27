/** CSV export of messages (MSG-046): same columns and formats as v1. */
import type { MessageBody, MessageSummary } from '@mqx/mq-core';

/** Lets spreadsheet programs recognise UTF-8. */
const BOM = '\ufeff';

/**
 * Spreadsheet programs run a text that starts like this as a formula, and anyone who can put a message chooses its text.
 * An apostrophe makes it plain text (MSG-048). Numbers are harmless.
 */
const FORMULA = /^[=+\-@\t\r\n]/u;
const NUMBER = /^[+-]?\d+(?:[.,]\d+)?$/u;
const harmless = (text: string): string => (FORMULA.test(text) && !NUMBER.test(text) ? `'${text}` : text);

const line = (values: (string | number)[]): string => `${values.map((v) => `"${(typeof v === 'string' ? harmless(v) : String(v)).replaceAll('"', '""')}"`).join(',')}\r\n`;

const pad = (n: number, length = 2): string => String(n).padStart(length, '0');

/** `yyyy-MM-dd-HH.mm.ss.ffffff` in local time; MQ itself keeps hundredths of a second. */
export function csvTimestamp(time: number | undefined): string {
  if (time === undefined) return '';
  const d = new Date(time);
  const date = `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return `${date}-${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}000`;
}

export function csvHeader(includeHex: boolean): string {
  const names = ['PutTimestamp', 'Format', 'Priority', 'Length', 'Data', ...(includeHex ? ['CCSID', 'Encoding', 'Hex'] : [])];
  return BOM + line(names);
}

export function csvRow(m: MessageSummary, body: MessageBody, includeHex: boolean): string {
  const hex = includeHex ? [m.ccsid, m.encoding, Buffer.from(body.data).toString('hex').toUpperCase()] : [];
  return line([csvTimestamp(m.putTime), m.format, m.priority, body.length, body.text ?? '', ...hex]);
}
