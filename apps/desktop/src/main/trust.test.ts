import { describe, expect, it } from 'vitest';
import type { RecentConnection } from '../shared/types.ts';
import { Trust } from './trust.ts';

const base = { id: '1', queueManager: 'QM1', filter: { prefix: '' }, lastUsed: '2026-01-01T00:00:00.000Z', kind: 'remoteManager' as const };
const withExit: RecentConnection = { ...base, host: 'h', port: 1414, channel: 'C', securityExit: { name: '/exits/used(Entry)' } };
const withCcdt: RecentConnection = { ...base, ccdtUrl: 'file:///used.json' };

describe('exit libraries (ARC-014)', () => {
  it('accepts a name without a folder: MQ finds it on its own exit path', () => {
    expect(new Trust(() => []).mayLoadExit('exit(Entry)')).toBe(true);
  });

  it('accepts a path only once the user chose it, whatever the entry point', () => {
    const trust = new Trust(() => []);
    expect(trust.mayLoadExit('/exits/mine(Entry)')).toBe(false);
    expect(trust.mayLoadExit('C:\\exits\\mine.dll(Entry)')).toBe(false);
    trust.addExit('/exits/mine');
    expect(trust.mayLoadExit('/exits/mine(Entry)')).toBe(true);
    expect(trust.mayLoadExit('/exits/mine(Other)')).toBe(true);
    expect(trust.mayLoadExit('/exits/mine2(Entry)')).toBe(false);
  });

  it('accepts exactly what a recent connection used, for as long as it is there', () => {
    let recent = [withExit];
    const trust = new Trust(() => recent);
    expect(trust.mayLoadExit('/exits/used(Entry)')).toBe(true);
    expect(trust.mayLoadExit('/exits/used(Other)')).toBe(false);
    recent = [];
    expect(trust.mayLoadExit('/exits/used(Entry)')).toBe(false);
  });
});

describe('CCDTs', () => {
  it('accepts those chosen, confirmed or used before', () => {
    const trust = new Trust(() => [withCcdt, withExit]);
    expect(trust.mayUseCcdt('file:///used.json')).toBe(true);
    expect(trust.mayUseCcdt('https://example.com/new.json')).toBe(false);
    trust.addCcdt('https://example.com/new.json');
    expect(trust.mayUseCcdt('https://example.com/new.json')).toBe(true);
  });
});

describe('MQ client folders', () => {
  it('accepts a custom folder only when chosen, or when it is the one in use', () => {
    const trust = new Trust(() => []);
    const custom = { mode: 'custom', path: '/mq' } as const;
    expect(trust.mayUseClient({ mode: 'auto' }, custom)).toBe(true);
    expect(trust.mayUseClient(custom, { mode: 'auto' })).toBe(false);
    expect(trust.mayUseClient(custom, { mode: 'custom', path: '/other' })).toBe(false);
    expect(trust.mayUseClient(custom, custom)).toBe(true);
    trust.addClientFolder('/mq');
    expect(trust.mayUseClient(custom, { mode: 'auto' })).toBe(true);
  });
});
