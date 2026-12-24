/**
 * Message properties as an MQRFH2 header with a `usr` folder, which the queue manager turns into properties, as for
 * JMS (MSG-069). MQSETMP is not used: `ibmmq` passes UTF-8 text in the character set of the computer, which is wrong
 * on Windows, and it has no decimal numbers. For the same reason properties are read from this header, not with MQINQMP.
 */
import { decodeMessageText } from '@mqx/codepages';
import type { MessageProperty, PropertyValue } from '@mqx/mq-core';

/** UTF-8, of the header and of the properties in it. */
export const HEADER_CCSID = 1208;
const FIXED_LENGTH = 36;

const escapeXml = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** `format` and `ccsid` describe the data after the header. The integers are little-endian. */
export function propertiesHeader(properties: readonly MessageProperty[], format: string, ccsid: number, encoding: number): Buffer {
  const values = properties.map(({ name, type, value }) => `<${name}${type === 'string' ? '' : ` dt='${type}'`}>${escapeXml(value)}</${name}>`);
  const text = Buffer.from(`<usr>${values.join('')}</usr>`, 'utf8');
  const folder = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, ' ')]);
  const header = Buffer.alloc(FIXED_LENGTH + 4);
  header.write('RFH ', 0, 'latin1');
  header.writeInt32LE(2, 4);
  header.writeInt32LE(header.length + folder.length, 8);
  header.writeInt32LE(encoding, 12);
  header.writeInt32LE(ccsid, 16);
  header.write(format.padEnd(8), 20, 'latin1');
  header.writeInt32LE(0, 28); // flags
  header.writeInt32LE(HEADER_CCSID, 32);
  header.writeInt32LE(folder.length, FIXED_LENGTH);
  return Buffer.concat([header, folder]);
}

/** How data is written: from the MQMD for the first header, and from each header for what follows it. */
export interface DataFormat {
  format: string;
  ccsid: number;
  encoding: number;
}

const RFH2 = 'MQHRF2';

/**
 * Properties in the MQRFH2 headers at the start of a message. `needed` is set when the data ends before the headers
 * do: at least that many bytes have to be read.
 */
export function readHeaders(data: Buffer, first: DataFormat): { properties: PropertyValue[]; needed?: number } {
  const properties: PropertyValue[] = [];
  let { format, ccsid, encoding } = first;
  let start = 0;
  while (format === RFH2) {
    if (data.length < start + FIXED_LENGTH) return { properties, needed: start + FIXED_LENGTH };
    const little = (encoding & 0xf) === 2;
    const int = (at: number) => (little ? data.readInt32LE(at) : data.readInt32BE(at));
    const end = start + int(start + 8);
    if (end < start + FIXED_LENGTH) break; // not a header, whatever the format says
    if (data.length < end) return { properties, needed: end };
    const folderCcsid = int(start + 32);
    for (let at = start + FIXED_LENGTH; at + 4 <= end; ) {
      const length = int(at);
      at += 4;
      if (length < 0 || at + length > end) break;
      properties.push(...readFolder(decodeMessageText(data.subarray(at, at + length), folderCcsid, encoding)));
      at += length;
    }
    format = decodeMessageText(data.subarray(start + 20, start + 28), ccsid, encoding).trim();
    // Zero or less: as the header itself (MQCCSI_INHERIT).
    const next = { ccsid: int(start + 16), encoding: int(start + 12) };
    if (next.ccsid > 0) ccsid = next.ccsid;
    encoding = next.encoding;
    start = end;
  }
  return { properties };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

const unescapeXml = (text: string): string =>
  text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w+));/giu, (all, hex: string | undefined, decimal: string | undefined, name: string | undefined) => {
    if (name !== undefined) return ENTITIES[name] ?? all;
    const code = hex === undefined ? Number(decimal) : parseInt(hex, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

const TOKEN = /<(\/?)([^\s<>/]+)((?:"[^"]*"|'[^']*'|[^<>"'])*)>|[^<]+/gu;

/** `<folder><name dt='type'>value</name>…</folder>`. A folder that is not like that is shown as it is. */
function readFolder(xml: string): PropertyValue[] {
  const found: PropertyValue[] = [];
  const open: { name: string; type: string; text: string; parent: boolean }[] = [];
  const close = (): void => {
    const element = open.pop();
    if (!element || element.parent || open.length === 0) return;
    const path = [...open.map((e) => e.name), element.name];
    found.push({ name: path.slice(path[0] === 'usr' ? 1 : 0).join('.'), type: element.type, value: unescapeXml(element.text) });
  };
  const text = xml.replace(/[\0 ]+$/u, '');
  let end = 0;
  let roots = 0;
  for (const token of text.matchAll(TOKEN)) {
    const [all, slash, name, attributes = ''] = token;
    if (token.index !== end) break;
    const current = open.at(-1);
    if (name === undefined) {
      if (current) current.text += all;
      else if (all.trim() !== '') break;
    } else if (slash) {
      if (current?.name !== name) break;
      close();
    } else {
      if (current) current.parent = true;
      else roots++;
      const type = /\bxsi:nil\s*=\s*["']true["']/u.test(attributes) ? 'null' : (/\bdt\s*=\s*["']([^"']*)["']/u.exec(attributes)?.[1] ?? 'string');
      open.push({ name, type, text: '', parent: false });
      if (attributes.endsWith('/')) close();
    }
    end = token.index + all.length;
  }
  const complete = open.length === 0 && roots > 0 && end === text.length;
  return complete ? found : [{ name: /<([^\s<>/]+)/u.exec(xml)?.[1] ?? 'MQRFH2', type: 'string', value: xml.trim() }];
}
