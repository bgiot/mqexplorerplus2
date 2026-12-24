/** Hexadecimal text helpers for IDs and the hex view. */
import { decodeForDisplay } from '@mqx/codepages';

export const toHex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export function fromHex(hex: string): Uint8Array {
  return Uint8Array.from({ length: hex.length / 2 }, (_, i) => Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16));
}

/** An ID as characters of the display code page; empty when it is not set. */
export const idText = (hex: string, displayCcsid: number): string => (/^0*$/u.test(hex) ? '' : decodeForDisplay(fromHex(hex), displayCcsid));

/** An ID typed by the user, with or without spaces, filled up with zeros as MQ does; undefined when it is not one. */
export function readId(text: string): string | undefined {
  const digits = text.replaceAll(/\s/gu, '').toLowerCase();
  return /^(?:[\da-f]{2}){1,24}$/u.test(digits) ? digits.padEnd(48, '0') : undefined;
}
