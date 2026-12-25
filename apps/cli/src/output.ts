/** What a command prints (CLI-020, CLI-021). */
import { formatMqError, type MqError } from '@mqx/mq-core';

export interface Column<R> {
  title: string;
  value: (row: R) => string | number | undefined;
  /** Numbers. */
  right?: boolean;
}

/** Where the text goes: resolves once more can be written, so a slow reader does not fill the memory. */
export interface Sink {
  write(text: string | Uint8Array): Promise<void>;
  terminal: boolean;
}

/** On one line, and without control characters, which could make a terminal do things. */
export const plain = (text: string): string => text.replaceAll(/[\p{Cc}\p{Bidi_Control}]/gu, '·');
/** The same, keeping the lines. */
export const plainLines = (text: string): string => text.replaceAll(/\r\n/gu, '\n').replaceAll(/[^\P{Cc}\n\t]|\p{Bidi_Control}/gu, '·');

export class Output {
  constructor(
    readonly json: boolean,
    private readonly out: Sink,
    private readonly err: Sink,
  ) {}

  /** One object, or lines for people. */
  async object(value: object, lines: () => string): Promise<void> {
    await this.out.write(this.json ? `${JSON.stringify(value, undefined, 2)}\n` : `${lines()}\n`);
  }

  /** A list, which may come in parts. As JSON each part is written at once; a table must see all to know its widths. */
  async list<R extends object>(columns: readonly Column<R>[], parts: AsyncIterable<readonly R[]>): Promise<void> {
    if (!this.json) {
      const rows: R[] = [];
      for await (const part of parts) for (const row of part) rows.push(row);
      await this.out.write(table(columns, rows));
      return;
    }
    let first = true;
    for await (const part of parts) {
      if (part.length === 0) continue;
      await this.out.write((first ? '[\n' : ',\n') + part.map((row) => `  ${JSON.stringify(row)}`).join(',\n'));
      first = false;
    }
    await this.out.write(first ? '[]\n' : '\n]\n');
  }

  /** Text of a message: unchanged, except for the eyes of someone at a terminal. */
  async text(text: string): Promise<void> {
    await this.out.write(this.out.terminal ? `${plainLines(text)}\n` : text);
  }

  /** With `--json` the results tell the same. */
  async warn(message: string): Promise<void> {
    if (!this.json) await this.err.write(`Warning: ${plainLines(message)}\n`);
  }

  async error(error: MqError): Promise<void> {
    if (this.json) await this.err.write(`${JSON.stringify({ error })}\n`);
    else await this.err.write(`${[formatMqError(error), ...Object.entries(error.details).filter(([, v]) => v !== '').map(([k, v]) => `  ${k}: ${v}`)].map(plain).join('\n')}\n`);
  }
}

export function table<R>(columns: readonly Column<R>[], rows: readonly R[]): string {
  const cells = [columns.map((c) => c.title), ...rows.map((row) => columns.map((c) => plain(String(c.value(row) ?? ''))))];
  const widths = columns.map((_, i) => cells.reduce((max, line) => Math.max(max, line[i]?.length ?? 0), 0));
  return cells
    .map((line) =>
      line
        .map((cell, i) => (columns[i]?.right ? cell.padStart(widths[i] ?? 0) : cell.padEnd(widths[i] ?? 0)))
        .join('  ')
        .trimEnd(),
    )
    .map((line) => `${line}\n`)
    .join('');
}

/** Offset, bytes and what they are in ASCII. */
export function hexDump(data: Uint8Array): string {
  const lines: string[] = [];
  for (let at = 0; at < data.length; at += 16) {
    const bytes = [...data.subarray(at, at + 16)];
    const hex = bytes.map((b) => b.toString(16).padStart(2, '0')).join(' ');
    lines.push(`${at.toString(16).padStart(8, '0')}  ${hex.padEnd(47)}  ${bytes.map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join('')}`);
  }
  return lines.join('\n');
}
