import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ClientLocation } from './mq-client.ts';
import { mqDataFolder } from './mq-data-folder.ts';

const bundled: ClientLocation = { source: 'bundled', root: '/b', libDir: '/b/lib64' };
let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'mqx-home-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const folder = (env: Record<string, string>, location = bundled, platform: NodeJS.Platform = 'linux') => mqDataFolder(location, platform, env, () => '/own');

describe('mqDataFolder (ARC-025)', () => {
  it('leaves the client its folder in the home folder, and nothing else there', () => {
    expect(folder({ HOME: home })).toBeUndefined();
    expect(readdirSync(join(home, 'IBM/MQ/data'))).toEqual(['errors']);
    expect(readdirSync(join(home, 'IBM/MQ/data/errors'))).toEqual([]);
  });

  it('takes another one when there is no home folder', () => {
    expect(folder({})).toBe('/own');
    expect(folder({ HOME: join(home, 'missing') })).toBe('/own');
    expect(existsSync(join(home, 'missing'))).toBe(false);
  });

  it('takes another one when a file is in the way', () => {
    writeFileSync(join(home, 'IBM'), '');
    expect(folder({ HOME: home })).toBe('/own');
  });

  // Windows has no read-only folders, and root may write everywhere.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0).each(['', 'IBM', 'IBM/MQ/data', 'IBM/MQ/data/errors'])('takes another one when home/%s is read-only', (part) => {
    mkdirSync(join(home, part), { recursive: true });
    chmodSync(join(home, part), 0o555);
    expect(folder({ HOME: home })).toBe('/own');
    chmodSync(join(home, part), 0o755);
  });

  it('reads the home folder of Windows from HOMEDRIVE and HOMEPATH, as MQ does', () => {
    const [drive, rest] = [home.slice(0, 2), home.slice(2)];
    expect(folder({ HOMEDRIVE: drive, HOMEPATH: rest }, bundled, 'win32')).toBeUndefined();
    expect(existsSync(join(home, '.mqm'))).toBe(false);
    expect(folder({ HOMEDRIVE: drive, HOMEPATH: join(rest, 'missing'), HOME: home }, bundled, 'win32')).toBe('/own');
  });

  it('respects a folder that the user has chosen', () => {
    expect(folder({ MQ_OVERRIDE_DATA_PATH: '/mine' })).toBeUndefined();
  });

  it('does not touch an installed client, which has its own folder', () => {
    expect(folder({}, { ...bundled, source: 'installed' })).toBeUndefined();
    expect(folder({}, { ...bundled, source: 'custom', root: home })).toBeUndefined();
    writeFileSync(join(home, 'README.Redist'), '');
    expect(folder({}, { ...bundled, source: 'custom', root: home })).toBe('/own');
  });

  it('does the same for the installed client of macOS, which has none', () => {
    expect(folder({}, { ...bundled, source: 'installed' }, 'darwin')).toBe('/own');
  });

  it('leaves the error to MQ when the other folder cannot be made', () => {
    expect(mqDataFolder(bundled, 'linux', {}, () => { throw new Error('no'); })).toBeUndefined();
  });
});
