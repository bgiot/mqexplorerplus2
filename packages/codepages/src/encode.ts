/** Encoding text into a CCSID, for messages the app puts (MSG-064). The exact reverse of `decode`. */
import { ccsidToCodePage } from './ccsid.ts';
import { ASCII_CODE_PAGES, canDecode, decode, UnsupportedCcsidError } from './decode.ts';

/** The text has characters that the target code page lacks. */
export class UnencodableTextError extends Error {
  constructor(
    readonly ccsid: number,
    /** The first few of them, each once. */
    readonly characters: readonly string[],
  ) {
    super(`CCSID ${ccsid} has no character for ${characters.join(' ')}`);
    this.name = 'UnencodableTextError';
  }
}

const UTF8 = 65001;
const UTF16_LE = new Set([1200, 13488, 17584]);
const UTF16_BE = 1201;
/** Switches character sets with escape sequences, so it has no fixed bytes per character. */
const STATEFUL = new Set([50220]);

export function canEncode(ccsid: number): boolean {
  return UTF16_LE.has(ccsidToCodePage(ccsid)) || (canDecode(ccsid) && !STATEFUL.has(ccsidToCodePage(ccsid)));
}

const tables = new Map<number, ReadonlyMap<string, readonly number[]>>();

/** Character to bytes, found by decoding every one-byte and two-byte sequence. */
function encodeTable(ccsid: number): ReadonlyMap<string, readonly number[]> {
  const known = tables.get(ccsid);
  if (known) return known;
  const table = new Map<string, readonly number[]>();
  const add = (...bytes: number[]): boolean => {
    const text = decode(Uint8Array.from(bytes), ccsid);
    if ([...text].length !== 1 || text === '\ufffd') return false;
    if (!table.has(text)) table.set(text, bytes);
    return true;
  };
  const single = ASCII_CODE_PAGES.has(ccsidToCodePage(ccsid)) ? 0x80 : 0x100;
  const lead: number[] = [];
  for (let b = 0; b < single; b++) if (!add(b)) lead.push(b);
  if (lead.length > 0 && isMultiByte(ccsid)) {
    for (const first of lead) for (let second = 0x40; second < 0x100; second++) add(first, second);
  }
  tables.set(ccsid, table);
  return table;
}

const MULTI_BYTE = new Set([932, 936, 949, 950, 51932, 51949, 54936]);
const isMultiByte = (ccsid: number): boolean => MULTI_BYTE.has(ccsidToCodePage(ccsid));

function encodeUtf16(text: string, littleEndian: boolean): Uint8Array {
  const bytes = new Uint8Array(text.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < text.length; i++) view.setUint16(i * 2, text.charCodeAt(i), littleEndian);
  return bytes;
}

/**
 * Bytes of the text in the given CCSID. UTF-16 without a byte order of its own (1200, 13488, 17584) comes out
 * little-endian, so the message must say so in its Encoding.
 */
export function encode(text: string, ccsid: number): Uint8Array {
  if (!canEncode(ccsid)) throw new UnsupportedCcsidError(ccsid);
  const cp = ccsidToCodePage(ccsid);
  if (cp === UTF8) return new TextEncoder().encode(text);
  if (UTF16_LE.has(cp)) return encodeUtf16(text, true);
  if (cp === UTF16_BE) return encodeUtf16(text, false);

  const table = encodeTable(ccsid);
  const bytes: number[] = [];
  const missing = new Set<string>();
  for (const character of text) {
    const encoded = table.get(character);
    if (encoded) for (const b of encoded) bytes.push(b);
    else if (missing.size < 5) missing.add(character);
  }
  if (missing.size > 0) throw new UnencodableTextError(ccsid, [...missing]);
  return Uint8Array.from(bytes);
}
