/** Changing queues, channels and listeners of the developer container. Works on its own objects and removes them. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ConnectionParams } from '@mqx/mq-core';
import { getStringListOrEmpty } from '@mqx/pcf';
import { IbmQueueManagerConnection } from '../src/index.ts';
import { close, connect, disconnect, MQC, mq, open, put, type HConn } from '../src/mqi.ts';
import { emptyQueue, setInhibitWithMqi } from '../src/admin-actions.ts';
import { PcfAgent } from '../src/pcf-agent.ts';

const host = process.env['MQX_IT_HOST'];
const QUEUE = 'MQX.IT.ADMIN';
const ALIAS = 'MQX.IT.ALIAS';
const REMOTE = 'MQX.IT.REMOTE';
const MODEL = 'MQX.IT.MODEL';
const XMIT = 'MQX.IT.XMIT';
const SENDER = 'MQX.IT.SDR';
const SVRCONN = 'MQX.IT.SVRCONN';
const LISTENER = 'MQX.IT.LISTENER';

describe.runIf(host)('admin actions', () => {
  let qm: IbmQueueManagerConnection;
  let raw: HConn;
  let pcf: PcfAgent;
  const password = process.env['MQX_IT_ADMIN_PASSWORD'] ?? '';
  const name = process.env['MQX_IT_QM'] ?? 'QM1';
  const params: ConnectionParams = { kind: 'remote', queueManager: name, host: host ?? '', port: 1414, channel: 'DEV.ADMIN.SVRCONN', userId: 'admin', password };

  const mqsc = (text: string) =>
    pcf.send(MQC.MQCMD_ESCAPE, [
      { kind: 'int', id: MQC.MQIACF_ESCAPE_TYPE, value: MQC.MQET_MQSC },
      { kind: 'string', id: MQC.MQCACF_ESCAPE_TEXT, value: text },
    ]);
  const cleanUp = async () => {
    for (const command of [
      `STOP CHANNEL(${SENDER}) MODE(TERMINATE) STATUS(INACTIVE)`,
      `STOP LISTENER(${LISTENER})`,
      `SET CHLAUTH(${SVRCONN}) TYPE(BLOCKUSER) ACTION(REMOVEALL)`,
      `SET CHLAUTH(${SVRCONN}) TYPE(USERMAP) ACTION(REMOVEALL)`,
      `DELETE CHANNEL(${SVRCONN})`,
      ...[`QALIAS(${ALIAS})`, `QREMOTE(${REMOTE})`, `QMODEL(${MODEL})`, `QLOCAL(${QUEUE}) PURGE`].map((o) => `DELETE ${o}`),
    ]) {
      try {
        mqsc(command);
      } catch {
        // It was not there, or not running.
      }
    }
    // These take a moment to stop.
    for (const command of [`DELETE CHANNEL(${SENDER})`, `DELETE LISTENER(${LISTENER})`, `DELETE QLOCAL(${XMIT}) PURGE`]) {
      for (let attempt = 0; attempt < 10; attempt++) {
        try {
          mqsc(command);
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 200));
        }
      }
    }
  };
  const fill = (count: number) => {
    const hObj = open(raw, Object.assign(new mq.MQOD(), { ObjectName: QUEUE }), MQC.MQOO_OUTPUT);
    for (let i = 0; i < count; i++) {
      put(hObj, new mq.MQMD(), Object.assign(new mq.MQPMO(), { Options: MQC.MQPMO_NO_SYNCPOINT | MQC.MQPMO_NEW_MSG_ID }), Buffer.from(`message ${i}`));
    }
    close(hObj);
  };
  const queue = async (q = QUEUE) => (await qm.describeQueues([q]))[0];
  const channel = async (c = SENDER) => (await qm.describeChannels([c]))[0];
  const listener = async () => (await qm.describeListeners([LISTENER]))[0];

  beforeAll(async () => {
    qm = await IbmQueueManagerConnection.connect(params);
    const cno = new mq.MQCNO();
    cno.Options = MQC.MQCNO_CLIENT_BINDING;
    cno.ClientConn = Object.assign(new mq.MQCD(), { ConnectionName: `${host}(1414)`, ChannelName: 'DEV.ADMIN.SVRCONN' });
    cno.SecurityParms = Object.assign(new mq.MQCSP(), { UserId: 'admin', Password: password });
    raw = connect(name, cno);
    pcf = new PcfAgent(raw, 'distributed', 'SYSTEM.ADMIN.COMMAND.QUEUE');
    await cleanUp();
    mqsc(`DEFINE QLOCAL(${QUEUE}) MAXDEPTH(10000)`);
    mqsc(`DEFINE QALIAS(${ALIAS}) TARGET(${QUEUE})`);
    mqsc(`DEFINE QREMOTE(${REMOTE}) RNAME(X) RQMNAME(OTHER) XMITQ(${XMIT})`);
    mqsc(`DEFINE QMODEL(${MODEL}) DEFTYPE(PERMDYN)`); // a queue made from it would stay
    mqsc(`DEFINE QLOCAL(${XMIT}) USAGE(XMITQ)`);
    // Nothing listens on port 1, so the channel keeps retrying.
    mqsc(`DEFINE CHANNEL(${SENDER}) CHLTYPE(SDR) CONNAME('localhost(1)') XMITQ(${XMIT})`);
    mqsc(`DEFINE CHANNEL(${SVRCONN}) CHLTYPE(SVRCONN)`);
    mqsc(`DEFINE LISTENER(${LISTENER}) TRPTYPE(TCP) PORT(14999) CONTROL(MANUAL)`);
  });

  afterAll(async () => {
    if (pcf) {
      await cleanUp();
      pcf.close();
    }
    if (raw) disconnect(raw);
    await qm?.disconnect();
  });

  it('allows and inhibits get and put for each type of queue', async () => {
    for (const q of [QUEUE, ALIAS, MODEL]) {
      await qm.changeQueue(q, { type: 'get', inhibited: true });
      await qm.changeQueue(q, { type: 'put', inhibited: true });
      expect(await queue(q)).toMatchObject({ getInhibited: true, putInhibited: true });
      await qm.changeQueue(q, { type: 'get', inhibited: false });
      expect(await queue(q)).toMatchObject({ getInhibited: false, putInhibited: true });
      await qm.changeQueue(q, { type: 'put', inhibited: false });
      expect(await queue(q)).toMatchObject({ getInhibited: false, putInhibited: false });
    }
    await qm.changeQueue(REMOTE, { type: 'put', inhibited: true });
    expect(await queue(REMOTE)).toMatchObject({ type: 'remote', putInhibited: true });
    expect(await queue()).toMatchObject({ type: 'local', maxDepth: 10000 }); // nothing else changed
    await expect(qm.changeQueue('NO.SUCH.QUEUE', { type: 'get', inhibited: true })).rejects.toMatchObject({ error: { reasonCode: 2085 } });
  });

  it('does the same with MQSET, without the command server', async () => {
    setInhibitWithMqi(raw, QUEUE, { type: 'get', inhibited: true });
    setInhibitWithMqi(raw, ALIAS, { type: 'put', inhibited: true });
    expect(await queue()).toMatchObject({ getInhibited: true, putInhibited: false });
    expect(await queue(ALIAS)).toMatchObject({ putInhibited: true });
    setInhibitWithMqi(raw, QUEUE, { type: 'get', inhibited: false });
    setInhibitWithMqi(raw, ALIAS, { type: 'put', inhibited: false });
    expect(() => setInhibitWithMqi(raw, MODEL, { type: 'get', inhibited: true })).toThrow('model queue');
    expect(await queue(MODEL)).toMatchObject({ getInhibited: false });
  });

  it('empties a queue with truncate, which refuses a queue in use', async () => {
    fill(20);
    expect(await queue()).toMatchObject({ depth: 20 });
    const hObj = open(raw, Object.assign(new mq.MQOD(), { ObjectName: QUEUE }), MQC.MQOO_INPUT_SHARED);
    await expect(qm.changeQueue(QUEUE, { type: 'truncate' })).rejects.toMatchObject({ error: { reasonName: 'MQRCCF_OBJECT_OPEN' } });
    expect(await queue()).toMatchObject({ depth: 20 });
    close(hObj);
    await qm.changeQueue(QUEUE, { type: 'truncate' });
    expect(await queue()).toMatchObject({ depth: 0 });
  });

  it('empties a queue message by message, in steps, also through an alias', async () => {
    fill(3000);
    let deleted = 0;
    let steps = 0;
    for (let empty = false; !empty; steps++) {
      const step = await qm.emptyQueue(ALIAS);
      deleted += step.deleted;
      empty = step.empty;
    }
    expect(deleted).toBe(3000);
    expect(steps).toBeGreaterThan(1);
    expect(await queue()).toMatchObject({ depth: 0 });

    fill(1);
    await qm.changeQueue(QUEUE, { type: 'get', inhibited: true });
    await expect(qm.emptyQueue(QUEUE)).rejects.toMatchObject({ error: { reasonName: 'MQRC_GET_INHIBITED', details: { Deleted: '0' } } });
    await qm.changeQueue(QUEUE, { type: 'get', inhibited: false });
    // What went before an error is counted.
    fill(4);
    let gone = 0;
    expect(() => emptyQueue(raw, QUEUE, () => ++gone === 2 && setInhibitWithMqi(raw, QUEUE, { type: 'get', inhibited: true }))).toThrow('MQRC_GET_INHIBITED');
    expect(gone).toBe(2);
    await qm.changeQueue(QUEUE, { type: 'get', inhibited: false });
    await expect(qm.emptyQueue(MODEL)).rejects.toMatchObject({ error: { details: { Queue: MODEL } } });
  });

  it('never uses a model queue for messages, and leaves no queue behind (MQO-025)', async () => {
    const dynamicQueues = () => pcf.send(MQC.MQCMD_INQUIRE_Q_NAMES, [{ kind: 'string', id: MQC.MQCA_Q_NAME, value: 'AMQ.*' }]).flatMap((r) => getStringListOrEmpty(r, MQC.MQCACF_Q_NAMES));
    fill(2);
    const { messages } = await qm.browseNext(await qm.startBrowse({ queue: QUEUE, criteria: {} }), 10);
    const before = dynamicQueues();
    const refused = { error: { message: expect.stringContaining('is a model queue') as string } };
    await expect(qm.forwardMessages(QUEUE, messages, MODEL)).rejects.toMatchObject(refused);
    await expect(qm.forwardMessages(QUEUE, messages, MODEL, true)).rejects.toMatchObject(refused);
    await expect(qm.putMessages({ queue: MODEL, texts: ['x'], priority: 5, ccsid: 1208 })).rejects.toMatchObject(refused);
    await expect(qm.startBrowse({ queue: MODEL, criteria: {} })).rejects.toMatchObject(refused);
    await expect(qm.openLoad({ queue: MODEL, context: 'default', transaction: false })).rejects.toMatchObject(refused);
    await expect(qm.openUnload({ queue: MODEL, remove: true, transaction: false })).rejects.toMatchObject(refused);
    expect(dynamicQueues()).toEqual(before);
    expect(await queue()).toMatchObject({ depth: messages.length });
    // MQ ignores spaces at the end: this is the queue itself, not a model.
    expect(await qm.deleteMessages(`${QUEUE} `, messages)).toBe(messages.length);
  });

  it('does not take a name with a space at the end for a model queue', async () => {
    const od = Object.assign(new mq.MQOD(), { ObjectName: MODEL });
    close(open(raw, od, MQC.MQOO_OUTPUT)); // a permanent dynamic queue, which could be deleted by closing it
    const dynamic = od.ObjectName.trim();
    const mqi = await IbmQueueManagerConnection.connect(params, { avoidPcf: true });
    try {
      await qm.putMessages({ queue: dynamic, texts: ['a', 'b'], priority: 5, ccsid: 1208 });
      expect((await mqi.describeQueues([`${dynamic} `]))[0]).toMatchObject({ type: 'local', depth: 2 });
      await mqi.changeQueue(`${dynamic} `, { type: 'put', inhibited: true });
      expect(await queue(dynamic)).toMatchObject({ depth: 2, putInhibited: true });
      expect(await qm.emptyQueue(`${dynamic} `)).toEqual({ deleted: 2, empty: true });
      expect(await queue(dynamic)).toMatchObject({ type: 'local', depth: 0 });
    } finally {
      await mqi.disconnect();
      mqsc(`DELETE QLOCAL(${dynamic}) PURGE`);
    }
  });

  it('shows the name of the program for every connection it makes', async () => {
    const applicationName = `mqx test ${process.pid}`;
    const own = await IbmQueueManagerConnection.connect(params, { applicationName });
    const connections = () => mqsc(`DISPLAY CONN(*) TYPE(CONN) WHERE(APPLTAG EQ '${applicationName}')`).flatMap((r) => r.parameters).filter((p) => p.kind === 'string' && p.value.includes('APPLTAG(')).length;
    try {
      expect(connections()).toBe(1);
      const session = await own.openUnload({ queue: QUEUE, remove: false, transaction: false });
      expect(connections()).toBe(2);
      session.close();
    } finally {
      await own.disconnect();
    }
  });

  it('starts, stops and resets a channel', async () => {
    expect(await channel()).toMatchObject({ type: 'sender', status: 'inactive' });
    await qm.changeChannel(SENDER, { type: 'start' });
    await expect.poll(async () => (await channel())?.status, { timeout: 15_000 }).toMatch(/binding|starting|retrying/u);
    await qm.changeChannel(SENDER, { type: 'stop', mode: 'force', inactive: false });
    await expect.poll(async () => (await channel())?.status, { timeout: 15_000 }).toBe('stopped');
    await qm.changeChannel(SENDER, { type: 'reset', sequenceNumber: 7 });
    await qm.changeChannel(SENDER, { type: 'resolve', action: 'backout' }); // nothing is in doubt: MQ accepts it all the same
    await expect(qm.changeChannel('NO.SUCH.CHANNEL', { type: 'start' })).rejects.toMatchObject({
      error: { message: 'Cannot start the channel', reasonName: 'MQRCCF_CHANNEL_NOT_FOUND', details: { Channel: 'NO.SUCH.CHANNEL' } },
    });

    await qm.changeChannel(SVRCONN, { type: 'stop', mode: 'quiesce', inactive: false });
    await expect.poll(async () => (await channel(SVRCONN))?.status).toBe('stopped');
    await qm.changeChannel(SVRCONN, { type: 'start' });
    await expect.poll(async () => (await channel(SVRCONN))?.status).toBe('inactive');
  });

  it('starts and stops a listener', async () => {
    expect(await listener()).toMatchObject({ port: 14999, status: 'stopped' });
    await qm.changeListener(LISTENER, { type: 'start' });
    await expect.poll(async () => (await listener())?.status, { timeout: 15_000 }).toBe('running');
    await qm.changeListener(LISTENER, { type: 'stop' });
    await expect.poll(async () => (await listener())?.status, { timeout: 15_000 }).toBe('stopped');
  });

  it('does not repeat a command that ended its own connection', async () => {
    // The same rules as DEV.ADMIN.SVRCONN has in the container: let the administrator in on this channel.
    mqsc(`SET CHLAUTH(${SVRCONN}) TYPE(USERMAP) CLNTUSER('admin') USERSRC(MAP) MCAUSER('mqm') ACTION(REPLACE)`);
    mqsc(`SET CHLAUTH(${SVRCONN}) TYPE(BLOCKUSER) USERLIST('nobody') ACTION(REPLACE)`);
    const other = await IbmQueueManagerConnection.connect({ ...params, channel: SVRCONN });
    expect(other.info.channel).toBe(SVRCONN);
    // The answer may or may not arrive before the connection ends.
    await other.changeChannel(SVRCONN, { type: 'stop', mode: 'terminate', inactive: false }).catch((e: unknown) => {
      expect(e).toMatchObject({ error: { message: 'The command was sent, but the connection ended before the answer' } });
    });
    await expect.poll(async () => (await channel(SVRCONN))?.status, { timeout: 15_000 }).toBe('stopped');
    await expect(other.describeQueues([QUEUE])).rejects.toBeDefined();
    await other.disconnect();
    await qm.changeChannel(SVRCONN, { type: 'start' });
  });
});
