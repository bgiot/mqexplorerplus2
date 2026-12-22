import { describe, expect, it } from 'vitest';
import { ConnectRequestSchema, WorkerRequestSchema } from './schemas.ts';

describe('IPC schemas', () => {
  it('accepts a remote connect request', () => {
    const ok = ConnectRequestSchema.safeParse({
      params: { kind: 'remote', queueManager: 'QM1', host: 'h', port: 1414, channel: 'DEV.APP.SVRCONN', userId: 'app', password: 'x' },
      filter: { kind: 'prefix', prefix: '' },
      target: 'queueManager',
    });
    expect(ok.success).toBe(true);
  });

  it.each([
    [{ kind: 'remote', queueManager: 'QM1', host: '', port: 1414, channel: 'C' }, 'empty host'],
    [{ kind: 'remote', queueManager: 'QM1', host: 'h', port: 0, channel: 'C' }, 'port 0'],
    [{ kind: 'remote', queueManager: 'QM1', host: 'h', port: 1414, channel: 'C'.repeat(21) }, 'channel too long'],
    [{ kind: 'other', queueManager: 'QM1' }, 'unknown kind'],
  ] as [unknown, string][])('rejects %j (%s)', (params) => {
    expect(ConnectRequestSchema.safeParse({ params, filter: { kind: 'prefix', prefix: '' }, target: 'queueManager' }).success).toBe(false);
  });

  it('rejects an empty static list (CON-011)', () => {
    const r = ConnectRequestSchema.safeParse({ params: { kind: 'local', queueManager: '' }, filter: { kind: 'static', names: [] } });
    expect(r.success).toBe(false);
  });

  it('validates worker requests', () => {
    expect(WorkerRequestSchema.safeParse({ id: 1, type: 'list', kind: 'queues', filter: { kind: 'prefix', prefix: 'A' } }).success).toBe(true);
    expect(WorkerRequestSchema.safeParse({ id: 1, type: 'exec', command: 'rm -rf' }).success).toBe(false);
  });
});
