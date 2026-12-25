import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CsvExports } from './exports.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mqx-exports-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('CsvExports', () => {
  it('replaces the old file only once the export is complete', async () => {
    const path = join(dir, 'out.csv');
    writeFileSync(path, 'old');
    const exports = new CsvExports();
    const { exportId, name } = await exports.start(path, false, 'header\n');
    await exports.append(exportId, 'row\n');
    expect(name).toBe('out.csv');
    expect(readFileSync(path, 'utf8')).toBe('old');

    expect(await exports.finish(exportId, true)).toBe(path);
    expect(readFileSync(path, 'utf8')).toBe('header\nrow\n');
    expect(readdirSync(dir)).toEqual(['out.csv']);
  });

  it('leaves nothing behind when cancelled or abandoned', async () => {
    const exports = new CsvExports();
    const { exportId } = await exports.start(join(dir, 'a.csv'), false, 'header\n');
    await exports.start(join(dir, 'b.csv'), false, 'header\n');
    expect(await exports.finish(exportId, false)).toBeUndefined();
    await exports.abandonAll();
    expect(readdirSync(dir)).toEqual([]);
  });

  it('removes what was written when the file cannot be put in place', async () => {
    const path = join(dir, 'out.csv');
    mkdirSync(join(path, 'in-the-way'), { recursive: true }); // a folder cannot be replaced by a file
    const exports = new CsvExports();
    const { exportId } = await exports.start(path, false, 'header\n');
    await expect(exports.finish(exportId, true)).rejects.toThrow();
    expect(readdirSync(dir)).toEqual(['out.csv']);
  });
});
