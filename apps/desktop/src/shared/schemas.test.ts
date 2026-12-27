import { describe, expect, it } from 'vitest';
import { ConnectRequestSchema, ExportMessagesSchema, WorkerRequestSchema } from './schemas.ts';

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

  it('passes the token of a message on in every request about messages (MSG-012)', () => {
    const queue = 'Q';
    const key = { msgId: '1'.repeat(48), correlId: '2'.repeat(48), token: 'ab'.repeat(16) };
    const keys = [key];
    const options = { remove: true, header: true, messageIndex: false, descriptor: true, asciiColumn: false, asciiFile: false };
    for (const request of [
      { type: 'startBrowse', request: { queue, criteria: {}, after: { ...key, index: 3 } } },
      { type: 'readMessage', queue, key, maxBytes: 10 },
      { type: 'readProperties', queue, key },
      { type: 'readBodies', queue, keys },
      { type: 'matchBodies', queue, keys, criterion: { text: 'x' } },
      { type: 'deleteMessages', queue, keys },
      { type: 'forwardMessages', queue, keys, destination: 'D', copy: true },
      { type: 'startDump', jobId: 'f47ac10b-58cc-4372-a567-0e02b2c3d479', request: { type: 'unload', queue, keys, options, path: '/x' } },
    ]) {
      expect(WorkerRequestSchema.parse({ id: 1, ...request })).toEqual({ id: 1, ...request });
    }
    const message = { ...key, index: 1, groupId: key.msgId, length: 1, format: '', priority: 0, ccsid: 819, encoding: 273, sequence: 1 };
    const exported = { connectionId: 'f47ac10b-58cc-4372-a567-0e02b2c3d479', exportId: 'f47ac10b-58cc-4372-a567-0e02b2c3d479', queue, messages: [message] };
    expect(ExportMessagesSchema.parse(exported)).toEqual(exported);
    expect(WorkerRequestSchema.safeParse({ id: 1, type: 'readProperties', queue, key: { ...key, token: 'x' } }).success).toBe(false);
  });

  it('validates worker requests', () => {
    expect(WorkerRequestSchema.safeParse({ id: 1, type: 'list', kind: 'queues', filter: { kind: 'prefix', prefix: 'A' } }).success).toBe(true);
    expect(WorkerRequestSchema.safeParse({ id: 1, type: 'exec', command: 'rm -rf' }).success).toBe(false);
  });
});
