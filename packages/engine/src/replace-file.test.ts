import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { replaceFile } from './replace-file.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mqx-replace-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('writes a new file, and replaces an old one', async () => {
  const path = join(dir, 'a.mpd');
  await replaceFile(path, 'old');
  await replaceFile(path, Uint8Array.of(0x6e, 0x65, 0x77));
  expect(readFileSync(path, 'utf8')).toBe('new');
  expect(readdirSync(dir)).toEqual(['a.mpd']);
});

it('keeps the old file when writing stops half way', async () => {
  const path = join(dir, 'a.mpd');
  writeFileSync(path, 'old');
  async function* fails() {
    yield 'half';
    throw new Error('disk full');
  }
  await expect(replaceFile(path, fails() as unknown as string)).rejects.toThrow('disk full');
  expect(readFileSync(path, 'utf8')).toBe('old');
  expect(readdirSync(dir)).toEqual(['a.mpd']);
});

it('does not replace a folder', async () => {
  mkdirSync(join(dir, 'folder'));
  await expect(replaceFile(join(dir, 'folder'), 'x')).rejects.toThrow('EISDIR');
  expect(readdirSync(dir)).toEqual(['folder']);
});
