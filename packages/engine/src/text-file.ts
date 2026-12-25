/** Text files that are put as messages (MSG-062, MSG-067). */

/** UTF-8 or UTF-16 with a byte order mark, else UTF-8, else windows-1252 as older Windows editors write. */
export function decodeTextFile(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** UTF-8 or UTF-16 without NUL characters. Anything else may be binary, and reading it as text could damage it. */
export function isSurelyText(bytes: Uint8Array): boolean {
  const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
  try {
    if (!utf16) new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return !(utf16 ? decodeTextFile(bytes).includes('\0') : bytes.includes(0));
  } catch {
    return false;
  }
}

/** Lines of the text. A line break at the very end does not start another line. */
export function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|\n|\r/u);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}
