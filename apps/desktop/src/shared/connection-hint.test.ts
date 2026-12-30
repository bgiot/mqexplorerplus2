import { describe, expect, it } from 'vitest';
import { connectionHint } from './connection-hint.ts';
import type { ConnectionParams, MqError } from './types.ts';

const error = (reasonCode: number): MqError => ({ message: 'failed', reasonCode, details: {} });
const to = (host: string): ConnectionParams => ({ kind: 'remote', queueManager: 'QM1', host, port: 1414, channel: 'C' });

describe('hint about the local network on macOS (CON-072)', () => {
  it('shows where to allow the app', () => {
    const hint = connectionHint(error(2538), to('192.0.2.1'), true);
    expect(hint).toContain('Check the host and port');
    expect(hint).toContain('Privacy & Security > Local Network');
  });

  it('is there with a CCDT, of which the hosts are not known', () => {
    expect(connectionHint(error(2538), { kind: 'remote', queueManager: 'QM1', ccdtUrl: 'file.json' }, true)).toContain('Local Network');
  });

  it.each(['localhost', 'LOCALHOST', '127.0.0.1', '127.1.2.3', '::1'])('is not there for %s, which macOS never blocks', (host) => {
    expect(connectionHint(error(2538), to(host), true)).toBeUndefined();
  });

  it('is not there on other systems, for other errors, or for a local connection', () => {
    expect(connectionHint(error(2538), to('192.0.2.1'), false)).toBeUndefined();
    expect(connectionHint(error(2059), to('192.0.2.1'), true)).toBeUndefined();
    expect(connectionHint(error(2538), { kind: 'local', queueManager: 'QM1' }, true)).toBeUndefined();
  });
});
