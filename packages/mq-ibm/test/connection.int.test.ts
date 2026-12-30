/**
 * Integration tests against a real queue manager: the IBM MQ developer container (spec 11).
 * They run only when MQX_IT_HOST is set; see docs/development.md for the Docker setup.
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import type { RemoteConnectionParams } from '@mqx/mq-core';
import { IbmQueueManagerConnection, MqOperationError } from '../src/index.ts';
import type { HConn } from '../src/mqi.ts';
import { PcfAgent } from '../src/pcf-agent.ts';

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
    expect(qm.info.commandInputQueue).toBe('SYSTEM.ADMIN.COMMAND.QUEUE');
    expect(qm.info.connectionInfo).toBe(`${admin.queueManager} (admin@${admin.host}:${admin.port}/DEV.ADMIN.SVRCONN)`);
  });

  it('reads the CCSID of the queue manager, not that of this computer (MQO-001)', async () => {
    expect(qm.info.ccsid).toBeUndefined();
    expect(await qm.readCcsid()).toBe(1208);
  });

  it('reads and changes queues without PCF when asked to (MQO-021)', async () => {
    const mqi = await IbmQueueManagerConnection.connect(admin, { avoidPcf: true });
    try {
      expect(await mqi.readCcsid()).toBeUndefined();
      const inhibited = async () => (await mqi.describeQueues(['DEV.QUEUE.3']))[0]?.putInhibited;
      await mqi.changeQueue('DEV.QUEUE.3', { type: 'put', inhibited: true });
      expect(await inhibited()).toBe(true);
      await mqi.changeQueue('DEV.QUEUE.3', { type: 'put', inhibited: false });
      expect(await inhibited()).toBe(false);
      // Only a PCF command can tell this one, so it shows that none was used.
      expect((await mqi.describeQueues(['DEV.QUEUE.3']))[0]?.uncommitted).toBe('unknown');
      expect((await qm.describeQueues(['DEV.QUEUE.3']))[0]?.uncommitted).toBe(0);
    } finally {
      await mqi.disconnect();
    }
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

  it('reads queue details of every type (spec 08 §3.2)', async () => {
    const rows = await qm.describeQueues([
      'DEV.QUEUE.1',
      'SYSTEM.CHLAUTH.DATA.QUEUE',
      'SYSTEM.DEFAULT.ALIAS.QUEUE',
      'SYSTEM.DEFAULT.REMOTE.QUEUE',
      'SYSTEM.DEFAULT.MODEL.QUEUE',
      'NO.SUCH.QUEUE',
    ]);
    expect(rows[0]).toMatchObject({ name: 'DEV.QUEUE.1', type: 'local', maxDepth: 5000, getInhibited: false, putInhibited: false });
    expect(rows[0]?.depth).toBeGreaterThanOrEqual(0);
    expect(rows[0]?.uncommitted).toBeTypeOf('number');
    expect(rows[1]?.depth).toBeGreaterThan(0); // holds the default CHLAUTH rules
    expect(rows.slice(2, 5).map((r) => r.type)).toEqual(['alias', 'remote', 'model']);
    expect(rows[2]).not.toHaveProperty('depth');
    expect(rows[5]).toEqual({ name: 'NO.SUCH.QUEUE', deleted: true });
  });

  it('reads channel details and status (spec 08 §3.4)', async () => {
    const rows = await qm.describeChannels(['DEV.ADMIN.SVRCONN', 'SYSTEM.DEF.SENDER', 'SYSTEM.DEF.AMQP', 'NO.SUCH.CHANNEL']);
    expect(rows[0]).toEqual({ name: 'DEV.ADMIN.SVRCONN', type: 'server-connection', status: 'running', inDoubt: false, messages: expect.any(Number) as number, lastMessage: expect.stringMatching(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/u) as string }); // this connection
    expect(rows[0]?.messages).toBeGreaterThan(0);
    expect(rows[1]).toMatchObject({ type: 'sender', status: 'inactive' });
    expect(rows[1]).not.toHaveProperty('messages');
    expect(rows[2]).toMatchObject({ type: 'amqp' });
    expect(rows[3]).toEqual({ name: 'NO.SUCH.CHANNEL', deleted: true });
  });

  it('reads listener details and status (spec 08 §3.5)', async () => {
    const rows = await qm.describeListeners(['SYSTEM.LISTENER.TCP.1', 'SYSTEM.DEFAULT.LISTENER.TCP', 'NO.SUCH.LISTENER']);
    expect(rows[0]).toMatchObject({ protocol: 'tcp', port: 1414, status: 'running' });
    expect(rows[1]).toEqual({ name: 'SYSTEM.DEFAULT.LISTENER.TCP', protocol: 'tcp', status: 'stopped' });
    expect(rows[2]).toEqual({ name: 'NO.SUCH.LISTENER', deleted: true });
  });

  it('falls back to MQINQ for a user without access to the command server', async () => {
    const app = await IbmQueueManagerConnection.connect({
      ...admin,
      channel: 'DEV.APP.SVRCONN',
      userId: 'app',
      password: process.env['MQX_IT_APP_PASSWORD'] ?? 'passw0rd-app',
    });
    try {
      const rows = await app.describeQueues(['DEV.QUEUE.1', 'SYSTEM.ADMIN.COMMAND.QUEUE']);
      expect(rows[0]).toMatchObject({ type: 'local', maxDepth: 5000, uncommitted: 'unknown', putInhibited: false });
      expect(rows[0]).not.toHaveProperty('error');
      // EXP-008: not authorised at all, so the row stays with the reason and the PCF error as detail.
      expect(rows[1]).toMatchObject({ name: 'SYSTEM.ADMIN.COMMAND.QUEUE', error: { reasonCode: 2035 } });
      expect(rows[1]?.error?.details['PCFError']).toContain('2035');
    } finally {
      await app.disconnect();
    }
  });

  it('does not take a queue for deleted when the queues for commands are missing', async () => {
    const other = await IbmQueueManagerConnection.connect(admin);
    try {
      const { session } = other as unknown as { session: { hConn: HConn; pcf: PcfAgent } };
      session.pcf = new PcfAgent(session.hConn, 'distributed', 'NO.SUCH.COMMAND.QUEUE');
      const rows = await other.describeQueues(['DEV.QUEUE.1', 'NO.SUCH.QUEUE']);
      expect(rows[0]).toMatchObject({ type: 'local', maxDepth: 5000, uncommitted: 'unknown' });
      expect(rows[1]).toEqual({ name: 'NO.SUCH.QUEUE', deleted: true });
      const [channel] = await other.describeChannels(['DEV.ADMIN.SVRCONN']);
      expect(channel?.deleted).toBeUndefined();
      expect(channel?.error?.message).toContain('NO.SUCH.COMMAND.QUEUE, which commands need, does not exist');
    } finally {
      await other.disconnect();
    }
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
