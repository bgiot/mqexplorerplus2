/**
 * Reads the dump format (spec 06 §1) as written by v1, dmpmqmsg and qload. The input comes in pieces of any size, as
 * "binary strings": one character per byte (Latin-1), so every byte in the file ends up unchanged in the message.
 */
import type { MessageDescriptor, RawMessage } from '@mqx/mq-core';
import { ATTRIBUTES, type Attribute } from './attributes.ts';

/** The file is not a valid dump. The message names the line. */
export class DumpFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DumpFormatError';
  }
}

export interface DumpReadOptions {
  /** DMP-050 */
  convertId?: ((id: Uint8Array) => Uint8Array) | undefined;
}

const BYTE_ORDER_MARK = '\u00ef\u00bb\u00bf';
const BY_CODE = new Map(ATTRIBUTES.map((a) => [a.code, a]));
const MAX_INT = 2 ** 31 - 1;

const bytesOf = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0));

function hexDigit(code: number): number {
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 65 && code <= 70) return code - 55;
  if (code >= 97 && code <= 102) return code - 87;
  return -1;
}

/** Undefined when it is not hex. */
function parseHex(text: string): Uint8Array | undefined {
  if (text.length % 2 !== 0) return undefined;
  const bytes = new Uint8Array(text.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    const high = hexDigit(text.charCodeAt(i * 2));
    const low = hexDigit(text.charCodeAt(i * 2 + 1));
    if (high < 0 || low < 0) return undefined;
    bytes[i] = high * 16 + low;
  }
  return bytes;
}

/** Body of a message, which comes in many small parts: a long message has millions of lines. */
class GrowingBody {
  private bytes = new Uint8Array(256);
  private length = 0;

  append(part: Uint8Array): void {
    const length = this.length + part.length;
    if (length > this.bytes.length) {
      const larger = new Uint8Array(Math.max(length, this.bytes.length * 2));
      larger.set(this.bytes.subarray(0, this.length));
      this.bytes = larger;
    }
    this.bytes.set(part, this.length);
    this.length = length;
  }

  toBytes(): Uint8Array {
    return this.bytes.slice(0, this.length);
  }
}

export class DumpReader {
  private lineNumber = 0;
  /** Start of a line whose end has not come in yet. */
  private rest: string[] = [];
  private started = false;
  private current: { md: MessageDescriptor; data: GrowingBody; state: 'attributes' | 'data' } | undefined;

  constructor(private readonly options: DumpReadOptions = {}) {}

  /** Takes the next piece and returns the messages that are complete now. */
  push(piece: string): RawMessage[] {
    const messages: RawMessage[] = [];
    let start = 0;
    for (let end = piece.indexOf('\n'); end >= 0; end = piece.indexOf('\n', start)) {
      this.rest.push(piece.slice(start, end));
      this.endLine(messages);
      start = end + 1;
    }
    if (start < piece.length) this.rest.push(piece.slice(start));
    return messages;
  }

  /** Call after the last piece; returns the last message, if any. */
  end(): RawMessage[] {
    const messages: RawMessage[] = [];
    if (this.rest.length > 0) this.endLine(messages);
    if (this.current?.state === 'attributes') throw new DumpFormatError('Invalid end of file. Expected message data');
    this.finish(messages);
    return messages;
  }

  private endLine(messages: RawMessage[]): void {
    let line = this.rest.join('');
    this.rest = [];
    this.lineNumber++;
    if (line.endsWith('\r')) line = line.slice(0, -1);
    if (!this.started) {
      this.started = true;
      if (line.startsWith(BYTE_ORDER_MARK)) line = line.slice(BYTE_ORDER_MARK.length);
    }
    if (line.startsWith('*') || line.trim() === '') return;
    this.record(line, messages);
  }

  private finish(messages: RawMessage[]): void {
    if (this.current) messages.push({ md: this.current.md, body: this.current.data.toBytes() });
    this.current = undefined;
  }

  private record(line: string, messages: RawMessage[]): void {
    const type = line[0];
    if (type === 'A' || type === 'N') {
      if (this.current?.state === 'data') this.finish(messages);
      if (type === 'N' && this.current) throw this.error('Expected message at');
      this.current ??= { md: {}, data: new GrowingBody(), state: 'attributes' };
      if (type === 'A') this.attribute(line, this.current.md);
      return;
    }
    if (type !== 'X' && type !== 'S' && type !== 'T') {
      throw this.error(this.current?.state === 'attributes' ? 'Expected message at' : 'Expected message attribute at');
    }
    if (!this.current) throw this.error('Expected message attribute at');
    this.current.state = 'data';
    if (type === 'X') this.current.data.append(this.hexData(line));
    else if (type === 'S') this.current.data.append(this.stringData(line));
    else this.current.data.append(bytesOf(line.slice(2)));
  }

  private error(what: string): DumpFormatError {
    return new DumpFormatError(`${what} line ${this.lineNumber}`);
  }

  private attribute(line: string, md: MessageDescriptor): void {
    if (line.length < 5) throw this.error('Invalid attribute line on');
    const attribute = BY_CODE.get(line.slice(2, 5));
    if (!attribute) throw this.error('Unrecognised attribute on');
    if (line.length < 7) return; // no value: the default
    if (!this.setField(attribute, line.slice(6), md)) throw this.error('Invalid message attribute value on');
  }

  /** False when the value is not valid. */
  private setField(attribute: Attribute, value: string, md: MessageDescriptor): boolean {
    if (attribute.kind === 'version' || attribute.kind === 'int') {
      const number = Number(value);
      if (!/^\s*[+-]?\d+\s*$/u.test(value) || number > MAX_INT || number < -MAX_INT - 1) return false;
      if (attribute.kind === 'int') md[attribute.field] = number;
      return true;
    }
    const { field, length, kind, id } = attribute;
    let bytes = kind === 'text' ? bytesOf(value).subarray(0, length) : parseHex(value.trimEnd());
    if (!bytes || bytes.length > length) return false;
    if (id && this.options.convertId) bytes = this.options.convertId(bytes);
    const padded = new Uint8Array(length); // with NULs (DMP-010)
    padded.set(bytes);
    md[field] = padded;
    return true;
  }

  private hexData(line: string): Uint8Array {
    // What follows the hex, such as the ASCII column, does not count.
    const text = /^X *([^ ]*)/u.exec(line)?.[1] ?? '';
    const bytes = parseHex(text);
    if (!bytes) throw this.error('Badly formed HEX string on');
    return bytes;
  }

  private stringData(line: string): Uint8Array {
    const text = line.slice(1).trimStart();
    if (!text.startsWith('"')) return bytesOf(text.replace(/ +$/u, ''));
    const bytes: number[] = [];
    for (let i = 1; i < text.length && text[i] !== '"'; i++) {
      if (text[i] === '~' && text[++i] !== '"' && text[i] !== '~') throw this.error('Unexpected escape sequence on');
      bytes.push(text.charCodeAt(i));
    }
    return Uint8Array.from(bytes);
  }
}
