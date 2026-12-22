/**
 * Writes the dump format (spec 06 §1), byte for byte like v1. Text goes out as "binary strings": one character per
 * byte (Latin-1), so the caller writes them without any encoding.
 */
import type { RawMessage } from '@mqx/mq-core';
import { ATTRIBUTES, INT_DEFAULTS } from './attributes.ts';

export interface DumpWriteOptions {
  /** DMP-006 */
  messageIndex: boolean;
  /** DMP-012: the MQMD as `A` lines. */
  descriptor: boolean;
  /** DMP-021 */
  asciiColumn: boolean;
  /** DMP-022: text as `S` lines, only the rest as hex. */
  asciiFile: boolean;
  /** DMP-020: bytes per `X` line. */
  dataWidth: number;
  /** DMP-050 */
  convertId?: ((id: Uint8Array) => Uint8Array) | undefined;
}

export const DEFAULT_DATA_WIDTH = 25;

/** DMP-007: on every platform, because dmpmqmsg on Linux rejects files with CR LF. */
const NEW_LINE = '\n';

/** Large bodies go out in pieces of about this many characters. */
const PIECE = 64 * 1024;

const HEX = Array.from({ length: 256 }, (_, b) => b.toString(16).toUpperCase().padStart(2, '0'));
/** DMP-022: characters with the same code in most ASCII code pages. */
const INVARIANT = Array.from({ length: 256 }, (_, b) => /[a-zA-Z0-9 '()+,\-./:=?_]/u.test(String.fromCharCode(b)));

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => HEX[b]).join('');
const latin1 = (bytes: Uint8Array): string => Array.from(bytes, (b) => String.fromCharCode(b)).join('');
const utf8 = (text: string): string => latin1(new TextEncoder().encode(text));

/** DMP-005. The word QLOAD must stay in the first line: other tools look for it. */
export function dumpHeader(queueManager: string, queue: string, created: Date): string {
  return [`* QLOAD (MQ Explorer Plus 2) Created:${created.toISOString()}`, `* Qmgr  = ${utf8(queueManager)}`, `* Queue = ${utf8(queue)}`, '', ''].join(NEW_LINE);
}

/** Writes one message; `index` counts from 1. */
export function writeDumpMessage(message: RawMessage, index: number, options: DumpWriteOptions, write: (text: string) => void): void {
  let pending = '';
  const line = (text: string): void => {
    pending += text + NEW_LINE;
    if (pending.length >= PIECE) {
      write(pending);
      pending = '';
    }
  };
  if (options.messageIndex) line(`* Index ${index}`);
  if (options.descriptor) writeDescriptor(message, options, line);
  // Like dmpmqmsg. v1 wrote nothing here, and then could not tell where the next message starts.
  else line('N');
  if (options.asciiFile) writeMixed(message.body, options, line);
  else writeHex(message.body, 0, message.body.length, options, line);
  write(pending + NEW_LINE);
}

function writeDescriptor({ md }: RawMessage, options: DumpWriteOptions, line: (text: string) => void): void {
  for (const a of ATTRIBUTES) {
    if (a.kind === 'version') {
      line('A VER 2');
    } else if (a.kind === 'int') {
      line(`A ${a.code} ${md[a.field] ?? INT_DEFAULTS[a.field] ?? 0}`);
    } else if (!a.readOnly) {
      const value = md[a.field] ?? new Uint8Array(a.length);
      // A line break inside a name would break the file.
      if (a.kind === 'text') line(`A ${a.code} ${latin1(value).replace(/\0+$/u, '').replaceAll(/[\r\n]/gu, ' ')}`);
      else line(`A ${a.code} ${hex(a.id && options.convertId ? options.convertId(value) : value)}`);
    }
  }
}

function writeHex(body: Uint8Array, start: number, end: number, { dataWidth, asciiColumn }: DumpWriteOptions, line: (text: string) => void): void {
  if (start === end) {
    line('X ');
    return;
  }
  for (let at = start; at < end; at += dataWidth) {
    const stop = Math.min(at + dataWidth, end);
    let text = 'X ';
    for (let i = at; i < stop; i++) text += HEX[body[i] ?? 0];
    if (asciiColumn) {
      text += `${'  '.repeat(dataWidth + 1 - (stop - at))}<`;
      for (let i = at; i < stop; i++) {
        const b = body[i] ?? 0;
        text += b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
      }
      text += '>';
    }
    line(text);
  }
}

function writeMixed(body: Uint8Array, options: DumpWriteOptions, line: (text: string) => void): void {
  const runEnd = (start: number, invariant: boolean): number => {
    let end = start;
    while (end < body.length && INVARIANT[body[end] ?? 0] === invariant) end++;
    return end;
  };
  const width = options.dataWidth * 2 - 2;
  let at = 0;
  do {
    const end = runEnd(at, true);
    if (at === end) line('S '); // only when the body is empty or starts with other bytes
    for (; at < end; at += width) line(`S "${latin1(body.subarray(at, Math.min(at + width, end)))}"`);
    at = end;
    if (at < body.length) {
      const hexEnd = runEnd(at, false);
      writeHex(body, at, hexEnd, options, line);
      at = hexEnd;
    }
  } while (at < body.length);
}
