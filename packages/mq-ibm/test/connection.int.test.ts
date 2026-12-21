/**
 * Integration tests against a real queue manager: the IBM MQ developer container (spec 11).
 * They run only when MQX_IT_HOST is set; see docs/development.md for the Docker setup.
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import type { RemoteConnectionParams } from '@mqx/mq-core';
import { IbmQueueManagerConnection, MqOperationError } from '../src/index.ts';

const host = process.env['MQX_IT_HOST'];
const enabled = host !== undefined && host !== '';

const admin: RemoteConnectionParams = {
  kind: 'remote',
  queueManager: process.env['MQX_IT_QM'] ?? 'QM1',
  host: host ?? 'localhost',
  port: Number(process.env['MQX_IT_PORT'] ?? 1414),
  channel: 'DEV.ADMIN.SVRCONN',
  userId: 'admin',
  password: process.env['MQX_IT_ADMIN_PASSWORD'] ?? '',
};

describe.runIf(enabled)('IbmQueueManagerConnection against the developer container', () => {
  let qm: IbmQueueManagerConnection;

  beforeAll(async () => {
    qm = await IbmQueueManagerConnection.connect(admin);
  });

  afterAll(async () => {
    await qm?.disconnect();
  });

  it('reads the queue manager attributes (MQO-001)', () => {
    expect(qm.info.name).toBe(admin.queueManager);
    expect(qm.info.ccsid).toBeGreaterThan(0);
    expect(qm.info.commandInputQueue).toBe('SYSTEM.ADMIN.COMMAND.QUEUE');
    expect(qm.info.connectionInfo).toBe(`${admin.queueManager} (admin@${admin.host}:${admin.port}/DEV.ADMIN.SVRCONN)`);
  });

  it('lists queue names over PCF, without temporary dynamic queues', async () => {
    const names = await qm.listQueueNames({ kind: 'prefix', prefix: '' });
    expect(names).toEqual(expect.arrayContaining(['DEV.QUEUE.1', 'DEV.QUEUE.2', 'SYSTEM.ADMIN.COMMAND.QUEUE']));
    expect(names.some((n) => n.startsWith('AMQ.'))).toBe(false);
  });

  it('applies a prefix filter', async () => {
    const names = await qm.listQueueNames({ kind: 'prefix', prefix: 'DEV.' });
    expect(names.length).toBeGreaterThan(0);
    expect(names.every((n) => n.startsWith('DEV.'))).toBe(true);
  });

  it('returns an empty list when nothing matches', async () => {
    expect(await qm.listQueueNames({ kind: 'prefix', prefix: 'NO.SUCH.PREFIX.' })).toEqual([]);
    expect(await qm.listChannelNames({ kind: 'prefix', prefix: 'NO.SUCH.PREFIX.' })).toEqual([]);
  });

  it('lists channel and listener names', async () => {
    expect(await qm.listChannelNames({ kind: 'prefix', prefix: '' })).toEqual(
      expect.arrayContaining(['DEV.ADMIN.SVRCONN', 'DEV.APP.SVRCONN']),
    );
    expect(await qm.listListenerNames({ kind: 'prefix', prefix: '' })).toEqual(
      expect.arrayContaining(['SYSTEM.DEFAULT.LISTENER.TCP']),
    );
  });

  it('runs many commands on the same reply queue (MQO-054)', async () => {
    for (let i = 0; i < 5; i++) expect((await qm.listQueueNames({ kind: 'prefix', prefix: 'DEV.' })).length).toBeGreaterThan(0);
  });

  it('reports a wrong password as MQRC_NOT_AUTHORIZED', async () => {
    const err = await IbmQueueManagerConnection.connect({ ...admin, password: 'wrong-password' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MqOperationError);
    expect((err as MqOperationError).error).toMatchObject({
      message: 'Connection failed',
      reasonCode: 2035,
      reasonName: 'MQRC_NOT_AUTHORIZED',
    });
    expect(JSON.stringify((err as MqOperationError).error)).not.toContain('wrong-password');
  });

  it('reports an unreachable port with its reason code', async () => {
    const err = await IbmQueueManagerConnection.connect({ ...admin, port: 1 }).catch((e: unknown) => e);
    expect((err as MqOperationError).error.reasonCode).toBe(2538); // MQRC_HOST_NOT_AVAILABLE
  });
});
