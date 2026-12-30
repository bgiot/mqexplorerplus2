import { ccsidToCodePage } from './ccsid.ts';
import { DOS_TABLES, EBCDIC_TABLES } from './single-byte-tables.ts';

/** Raised when no decoder is available for a CCSID. */
export class UnsupportedCcsidError extends Error {
  constructor(readonly ccsid: number) {
    super(`Unsupported CCSID ${ccsid}`);
    this.name = 'UnsupportedCcsidError';
  }
}

/** Code page number → WHATWG encoding label understood by TextDecoder. */
const CODE_PAGE_TO_LABEL: ReadonlyMap<number, string> = new Map([
  [65001, 'utf-8'],
  [1200, 'utf-16le'],
  [1201, 'utf-16be'],
  [28592, 'iso-8859-2'],
  [28593, 'iso-8859-3'],
  [28594, 'iso-8859-4'],
  [28595, 'iso-8859-5'],
  [28596, 'iso-8859-6'],
  [28597, 'iso-8859-7'],
  [28598, 'iso-8859-8'],
  [28599, 'windows-1254'], // WHATWG maps iso-8859-9 to windows-1254
  [28603, 'iso-8859-13'],
  [28605, 'iso-8859-15'],
  [1250, 'windows-1250'],
  [1251, 'windows-1251'],
  [1252, 'windows-1252'],
  [1253, 'windows-1253'],
  [1254, 'windows-1254'],
  [1255, 'windows-1255'],
  [1256, 'windows-1256'],
  [1257, 'windows-1257'],
  [1258, 'windows-1258'],
  [874, 'windows-874'],
  [932, 'shift_jis'],
  [936, 'gbk'],
  [950, 'big5'],
  [20866, 'koi8-r'],
  [51932, 'euc-jp'],
  [51949, 'euc-kr'],
  [949, 'euc-kr'],
  [54936, 'gb18030'],
  [50220, 'iso-2022-jp'],
]);

/** Code pages that are plain 8-bit Latin-1 (byte value = code point). WHATWG would decode them as windows-1252. */
const LATIN1_CODE_PAGES = new Set([28591]);
/** 7-bit ASCII CCSIDs. Bytes ≥ 0x80 are decoded as Latin-1. */
export const ASCII_CODE_PAGES = new Set([367, 20127]);

function decodeLatin1(bytes: Uint8Array): string {
  let out = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return out;
}

function decodeSingleByte(bytes: Uint8Array, table: string): string {
  const parts: string[] = [];
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    parts.push(Array.from(bytes.subarray(i, i + chunk), (b) => table[b]).join(''));
  }
  return parts.join('');
}

/** EBCDIC code pages offered in the settings (MSG-051), as CCSIDs. */
export const EBCDIC_CCSIDS: readonly number[] = Object.keys(EBCDIC_TABLES).map(Number);

/** CCSIDs of two-byte Unicode whose byte order MQ takes from the message's Encoding. */
const UNICODE_BY_ENCODING = new Set([1200, 13488, 17584]);
const MQENC_INTEGER_MASK = 0xf;
const MQENC_INTEGER_NORMAL = 1;
/** A byte order mark is a character of the text like any other: positions count from it. */
const KEEP_MARK = { ignoreBOM: true };

/** Text of a message body (MSG-050). Never fails: an unknown CCSID is shown as Latin-1. */
export function decodeMessageText(bytes: Uint8Array, ccsid: number, encoding: number): string {
  if (UNICODE_BY_ENCODING.has(ccsid)) {
    const bigEndian = (encoding & MQENC_INTEGER_MASK) === MQENC_INTEGER_NORMAL;
    return new TextDecoder(bigEndian ? 'utf-16be' : 'utf-16le', KEEP_MARK).decode(bytes);
  }
  return canDecode(ccsid) ? decode(bytes, ccsid) : decodeLatin1(bytes);
}

/** One character per byte for IDs and the hex view; anything that does not print is a dot (MSG-031). */
export function decodeForDisplay(bytes: Uint8Array, ccsid: number): string {
  return decode(bytes, ccsid).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\ufffd]/gu, '.');
}

export function canDecode(ccsid: number): boolean {
  const cp = ccsidToCodePage(ccsid);
  return ccsid in EBCDIC_TABLES || ccsid in DOS_TABLES || LATIN1_CODE_PAGES.has(cp) || ASCII_CODE_PAGES.has(cp) || CODE_PAGE_TO_LABEL.has(cp);
}

/** Decodes bytes written in the given IBM CCSID. */
export function decode(bytes: Uint8Array, ccsid: number): string {
  const table = EBCDIC_TABLES[ccsid] ?? DOS_TABLES[ccsid];
  if (table !== undefined) return decodeSingleByte(bytes, table);
  const cp = ccsidToCodePage(ccsid);
  if (LATIN1_CODE_PAGES.has(cp) || ASCII_CODE_PAGES.has(cp)) return decodeLatin1(bytes);
  const label = CODE_PAGE_TO_LABEL.get(cp);
  if (label === undefined) throw new UnsupportedCcsidError(ccsid);
  return new TextDecoder(label, KEEP_MARK).decode(bytes);
}

/** CCSID used for everything v2 writes itself (PCF requests, MQMD of admin messages). */
export const UTF8_CCSID = 1208;

/** Encodes text as UTF-8 (CCSID 1208). */
export function encodeUtf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}
