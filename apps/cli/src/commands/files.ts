/** Files that commands read and write. */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { failure, UsageError } from '../errors.ts';
import type { Options, Values } from '../options.ts';

export const fileFailure = (what: string, e: unknown) => failure(`${what}${e instanceof Error && 'code' in e ? ` (${String(e.code)})` : ''}`);

export const forceOption = { force: { help: 'Replace the file if it exists' } } as const satisfies Options;

/** CLI-024. Known before connecting, so that a long search is not for nothing. */
export function checkTarget(file: string, values: Values): string {
  if (file.trim() === '') throw new UsageError('The name of the file is empty');
  if (!values.is('force') && existsSync(file)) throw new UsageError('The file exists already; --force replaces it');
  return file;
}

/** A file to read; `-` is the standard input, which can be used once. */
export function checkSource(file: string, values: Values): string {
  if (file === '-') {
    if (values.text('password-file') === '-' || values.text('tls-key-password-file') === '-') throw new UsageError('A password and a message cannot both come from the standard input');
  } else if (!existsSync(file)) throw new UsageError(`The file ${file} does not exist`);
  return file;
}

export async function readSource(file: string): Promise<Buffer> {
  try {
    if (file !== '-') return await readFile(file);
    const parts: Buffer[] = [];
    for await (const part of process.stdin) parts.push(Buffer.from(part as Uint8Array));
    return Buffer.concat(parts);
  } catch (e) {
    throw fileFailure('The file could not be read', e);
  }
}
