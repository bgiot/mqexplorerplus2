/**
 * Texts of message descriptors. `mqi.ts` keeps them as "binary strings", one character per byte (Latin-1), so dumps
 * get exactly the bytes MQ gave. Only what is shown is decoded.
 */
import { decodeMessageText } from '@mqx/codepages';

/** Any encoding: only UTF-16 depends on it, which no queue manager uses. */
const NO_ENCODING = 0;

/**
 * Text to show. `ccsid` is that of the queue manager over a local connection, where MQ does not translate descriptors,
 * and UTF-8 over a client connection, where it does (ARC-025).
 */
export function descriptorText(raw: unknown, ccsid: number): string {
  // Decoded before trimming: a byte that looks like a space can be part of a character.
  return decodeMessageText(Buffer.from(typeof raw === 'string' ? raw : '', 'latin1'), ccsid, NO_ENCODING).trim();
}

/** The bytes of a field, for a dump. */
export const descriptorBytes = (raw: unknown, length: number): Uint8Array => Buffer.from((typeof raw === 'string' ? raw : '').padEnd(length), 'latin1');
