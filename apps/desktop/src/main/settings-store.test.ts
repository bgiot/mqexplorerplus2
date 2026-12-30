import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addRecent, describeRecent, recentParams, toRecent } from '../shared/recent.ts';
import { DEFAULT_SETTINGS, validateSettings } from '../shared/settings.ts';
import type { ConnectRequest } from '../shared/types.ts';
import { SettingsStore } from './settings-store.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mqx-settings-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const request = (host: string, prefix = ''): ConnectRequest => ({
  params: { kind: 'remote', queueManager: 'QM1', host, port: 1414, channel: 'C', userId: 'u', password: 'top-secret' },
  filter: { kind: 'prefix', prefix },
  target: 'queueManager',
});
const at = (n: number) => new Date(2026, 0, n);

describe('SettingsStore', () => {
  it('starts with defaults and writes nothing until something changes', () => {
    const store = new SettingsStore(dir);
    expect(store.settings).toEqual(DEFAULT_SETTINGS);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('remembers the last parser definition of each queue (PRS-022)', () => {
    const store = new SettingsStore(dir);
    const parser = (queue: string, path: string, queueManagerId = 'QM1') => ({ queueManagerId, queue, path });
    store.rememberQueueParser(parser('Q.A', '/a.mpd'));
    store.rememberQueueParser(parser('Q.A', '/other.mpd', 'QM2'));
    store.rememberQueueParser(parser('Q.A', '/a2.mpd'));
    store.update({ settings: { ...store.settings, defaultPort: 1500 } });
    const reread = new SettingsStore(dir);
    expect(reread.queueParser('QM1', 'Q.A')).toBe('/a2.mpd');
    expect(reread.queueParser('QM2', 'Q.A')).toBe('/other.mpd');
    expect(reread.queueParser('QM1', 'Q.B')).toBeUndefined();
    for (let i = 0; i < 250; i++) store.rememberQueueParser(parser(`Q${i}`, '/x.mpd'));
    expect(store.queueParser('QM1', 'Q.A')).toBeUndefined();
    expect(store.queueParser('QM1', 'Q249')).toBe('/x.mpd');
  });

  it('keeps queues apart from queue managers in the recent connections (CON-030)', () => {
    const store = new SettingsStore(dir);
    let list = addRecent([], toRecent(request('h1'), '1', at(1)), 10);
    list = addRecent(list, toRecent(request('h1'), '2', at(2), 'Q.A'), 10);
    list = addRecent(list, toRecent(request('h1'), '3', at(3), 'Q.B'), 10);
    list = addRecent(list, toRecent(request('h1'), '4', at(4), 'Q.A'), 10);
    store.update({ recentConnections: list });
    const reread = new SettingsStore(dir).recentConnections;
    expect(reread.map((r) => [r.id, r.kind])).toEqual([['4', 'remoteQueue'], ['3', 'remoteQueue'], ['1', 'remoteManager']]);
    expect(reread[0] && describeRecent(reread[0])).toEqual({ title: 'Q.A@QM1', detail: 'u@h1:1414/C' });
  });

  it('keeps settings and recent connections, without any password (CON-034)', () => {
    const recent = toRecent(request('h1'), 'a', at(1));
    new SettingsStore(dir).update({ settings: { ...DEFAULT_SETTINGS, defaultPort: 1500 }, recentConnections: [recent] });
    const again = new SettingsStore(dir);
    expect(again.settings.defaultPort).toBe(1500);
    expect(again.recentConnections).toEqual([recent]);
    expect(readdirSync(dir)).toEqual(['settings.json']); // no temporary file left (SET-011)
    expect(readFileSync(join(dir, 'settings.json'), 'utf8')).not.toContain('top-secret');
  });

  it('keeps the TLS and advanced options, also without any password (CON-050 to CON-053)', () => {
    const tls = { cipherSpec: 'ANY_TLS12_OR_HIGHER', keyRepository: '/k.kdb', keyRepositoryPassword: 'top-secret', certificateLabel: 'me', peerName: '', fips: false };
    const base = { kind: 'remote', queueManager: 'QM1', userId: 'u', password: 'top-secret', tls } as const;
    const filter = { kind: 'prefix', prefix: '' } as const;
    const exit = { name: 'amqrspin(SCY_NTLM)', data: '' };
    const direct = toRecent({ params: { ...base, host: 'h', port: 1, channel: 'C', securityExit: exit }, filter }, 'a', at(1));
    const ccdt = toRecent({ params: { ...base, ccdtUrl: 'https://host/dir/ccdt.json' }, filter }, 'b', at(1));
    new SettingsStore(dir).update({ recentConnections: [direct, ccdt] });
    const again = new SettingsStore(dir).recentConnections;
    expect(again).toEqual([direct, ccdt]);
    expect(readFileSync(join(dir, 'settings.json'), 'utf8')).not.toContain('top-secret');
    expect(again.map(recentParams)).toEqual([
      { kind: 'remote', queueManager: 'QM1', userId: 'u', tls: { cipherSpec: tls.cipherSpec, keyRepository: '/k.kdb', certificateLabel: 'me' }, host: 'h', port: 1, channel: 'C', securityExit: { name: exit.name } },
      { kind: 'remote', queueManager: 'QM1', userId: 'u', tls: { cipherSpec: tls.cipherSpec, keyRepository: '/k.kdb', certificateLabel: 'me' }, ccdtUrl: 'https://host/dir/ccdt.json' },
    ]);
    expect(again.map((r) => describeRecent(r).detail)).toEqual(['u@h:1/C · TLS', 'u@CCDT ccdt.json · TLS']);
  });

  it('still reads connections of 1.0.0-rc.5 with the option to reconnect, which is gone (CON-053)', () => {
    const old = { id: 'a', kind: 'remoteManager', queueManager: 'QM1', filter: { prefix: '' }, lastUsed: at(1).toISOString(), userId: 'u', host: 'h', port: 1, channel: 'C' };
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ schemaVersion: 1, settings: {}, recentConnections: [{ ...old, reconnect: true }] }));
    const store = new SettingsStore(dir);
    expect(store.notice).toBeUndefined();
    expect(store.recentConnections).toEqual([old]);
  });

  it('fills in settings that an older file does not have', () => {
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ schemaVersion: 1, settings: { defaultPort: 1500 } }));
    expect(new SettingsStore(dir).settings).toEqual({ ...DEFAULT_SETTINGS, defaultPort: 1500 });
  });

  it.each(['{ not json', '[]', '{"schemaVersion":1,"settings":{"defaultPort":"x"}}', '{"schemaVersion":99,"settings":{}}'])(
    'keeps an unusable file aside and tells the user (SET-012): %s',
    (content) => {
      writeFileSync(join(dir, 'settings.json'), content);
      const store = new SettingsStore(dir);
      expect(store.settings).toEqual(DEFAULT_SETTINGS);
      const [kept] = readdirSync(dir);
      expect(kept).toMatch(/^settings\.corrupt-.*\.json$/u);
      expect(store.notice).toContain(kept);
      expect(readFileSync(join(dir, kept ?? ''), 'utf8')).toBe(content);
    },
  );

  it('takes over the theme of builds before settings.json', () => {
    writeFileSync(join(dir, 'preferences.json'), '{"theme":"dark"}');
    expect(new SettingsStore(dir).settings.theme).toBe('dark');
  });

  it('shortens the recent list when its maximum is lowered', () => {
    const store = new SettingsStore(dir);
    store.update({ recentConnections: ['a', 'b', 'c'].map((h) => toRecent(request(h), h, at(1))) });
    store.update({ settings: { ...DEFAULT_SETTINGS, maxRecentConnections: 2 } });
    expect(store.recentConnections.map((r) => r.id)).toEqual(['a', 'b']);
  });
});

describe('recent connections (CON-031)', () => {
  it('moves a repeated connection to the top, and keeps other filters apart', () => {
    let list = addRecent([], toRecent(request('h1'), '1', at(1)), 10);
    list = addRecent(list, toRecent(request('h2'), '2', at(2)), 10);
    list = addRecent(list, toRecent(request('h1', 'APP.'), '3', at(3)), 10);
    list = addRecent(list, toRecent(request('h1'), '4', at(4)), 10);
    expect(list.map((r) => r.id)).toEqual(['4', '3', '2']);
    expect(addRecent(list, toRecent(request('h9'), '5', at(5)), 2).map((r) => r.id)).toEqual(['5', '4']);
  });
});

describe('validateSettings', () => {
  it('accepts the defaults and names each invalid field', () => {
    expect(validateSettings(DEFAULT_SETTINGS)).toEqual({});
    const bad = validateSettings({
      ...DEFAULT_SETTINGS,
      autoRefreshInterval: 0,
      defaultPort: Number.NaN,
      defaultChannel: '',
      depthWarningThreshold: '101%',
      maxRecentConnections: 21,
      mqClient: { mode: 'custom', path: '' },
    });
    expect(Object.keys(bad).sort()).toEqual([
      'autoRefreshInterval',
      'defaultChannel',
      'defaultPort',
      'depthWarningThreshold',
      'maxRecentConnections',
      'mqClient',
    ]);
  });
});
