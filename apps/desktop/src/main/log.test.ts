import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { LogFiles } from './log.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mqx-log-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('writes one file a day in the layout of v1, and drops old ones (NFR-030)', () => {
  for (const name of ['2025-11-30.log', '2026-01-05.log', 'notes.txt']) writeFileSync(join(dir, name), '');
  let now = new Date(2026, 0, 31, 23, 59, 58, 7);
  const log = new LogFiles(dir, 'me', () => now);
  log.write('INFO', 'started');
  log.write('ERROR', 'failed\n2026-01-31 00:00:00.000::root::INFO::forged\n');
  now = new Date(2026, 1, 1, 0, 0, 1);
  log.write('WARN', 'next day');
  expect(readdirSync(dir).sort()).toEqual(['2026-01-05.log', '2026-01-31.log', '2026-02-01.log', 'notes.txt']);
  expect(readFileSync(join(dir, '2026-01-31.log'), 'utf8')).toBe(
    '2026-01-31 23:59:58.007::me::INFO::started\n2026-01-31 23:59:58.007::me::ERROR::failed\n    2026-01-31 00:00:00.000::root::INFO::forged\n',
  );
  expect(readFileSync(join(dir, '2026-02-01.log'), 'utf8')).toContain('::me::WARN::next day');
});

it('goes on when it cannot write', () => {
  writeFileSync(join(dir, 'file'), '');
  expect(() => new LogFiles(join(dir, 'file', 'logs'), 'me').write('INFO', 'x')).not.toThrow();
});
