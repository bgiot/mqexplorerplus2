/** Putting, deleting and forwarding against the developer container. Works on its own messages only and removes them. */
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MessageSummary } from '@mqx/mq-core';
import { IbmQueueManagerConnection } from '../src/index.ts';
import { close, connect, disconnect, getGrowing, MQC, mq, open, put, type HConn } from '../src/mqi.ts';

const host = process.env['MQX_IT_HOST'];
const source = 'DEV.QUEUE.2';
const target = 'DEV.QUEUE.3';

describe.runIf(host)('message actions', () => {
  let qm: IbmQueueManagerConnection;
  let raw: HConn;

  /** Messages of this test, found by their correlation ID. */
  async function mine(queue: string, correlId: string): Promise<MessageSummary[]> {
    const id = await qm.startBrowse({ queue, criteria: {} });
    const found: MessageSummary[] = [];
    for (;;) {
      const chunk = await qm.browseNext(id, 500);
      found.push(...chunk.messages.filter((m) => m.correlId === correlId));
      if (chunk.end) return found;
    }
  }
  const newId = () => randomBytes(24).toString('hex');
  const openRaw = (name: string, options: number) => open(raw, Object.assign(new mq.MQOD(), { ObjectName: name }), options);

  beforeAll(async () => {
    const password = process.env['MQX_IT_ADMIN_PASSWORD'] ?? '';
    const name = process.env['MQX_IT_QM'] ?? 'QM1';
    qm = await IbmQueueManagerConnection.connect({ kind: 'remote', queueManager: name, host: host ?? '', port: 1414, channel: 'DEV.ADMIN.SVRCONN', userId: 'admin', password });
    const cno = new mq.MQCNO();
    cno.Options = MQC.MQCNO_CLIENT_BINDING;
    cno.ClientConn = Object.assign(new mq.MQCD(), { ConnectionName: `${host}(1414)`, ChannelName: 'DEV.ADMIN.SVRCONN' });
    cno.SecurityParms = Object.assign(new mq.MQCSP(), { UserId: 'admin', Password: password });
    raw = connect(name, cno);
  });

  afterAll(async () => {
    await qm?.disconnect();
    if (raw) disconnect(raw);
  });

  it('puts text in the chosen CCSID, and deletes only the given messages', async () => {
    const correlId = newId();
    for (const ccsid of [500, 437, 1200, 1208]) {
      expect(await qm.putMessages({ queue: source, texts: [`été ${ccsid}`], priority: 7, ccsid, correlId })).toBe(1);
    }
    expect(await qm.putMessages({ queue: source, texts: ['a', '', 'c'], priority: 0, ccsid: 819, correlId })).toBe(3);

    const all = await mine(source, correlId);
    expect(all.map((m) => [m.preview, m.priority, m.ccsid, m.format])).toEqual([
      ['été 500', 7, 500, 'MQSTR'],
      ['été 437', 7, 437, 'MQSTR'],
      ['été 1200', 7, 1200, 'MQSTR'],
      ['été 1208', 7, 1208, 'MQSTR'],
      ['a', 0, 819, 'MQSTR'],
      ['', 0, 819, 'MQSTR'],
      ['c', 0, 819, 'MQSTR'],
    ]);
    expect(await qm.matchTexts(source, all, 'ÉTÉ')).toEqual([true, true, true, true, false, false, false]);
    expect((await qm.readBodies(source, all)).map((b) => b?.text)).toEqual(all.map((m) => m.preview));

    const some = all.slice(0, 5);
    expect(await qm.deleteMessages(source, some)).toBe(5);
    expect((await mine(source, correlId)).map((m) => m.preview)).toEqual(['', 'c']);
    // The five are gone already: skipped, without an error.
    expect(await qm.deleteMessages(source, all)).toBe(2);
    expect(await qm.readBodies(source, some.slice(0, 1))).toEqual([null]);
    expect(await mine(source, correlId)).toEqual([]);
  });

  it('puts nothing when a character does not exist in the CCSID', async () => {
    const correlId = newId();
    await expect(qm.putMessages({ queue: source, texts: ['ok', '10 €'], priority: 4, ccsid: 850, correlId })).rejects.toMatchObject({
      error: { message: 'CCSID 850 has no character for €', details: { Put: '0' } },
    });
    expect(await mine(source, correlId)).toEqual([]);
  });

  it('forwards messages unchanged, with their IDs, properties and any length', async () => {
    const correlId = newId();
    const long = `${'x'.repeat(200_000)}${randomUUID()}`;
    await qm.putMessages({ queue: source, texts: ['first', long], priority: 3, ccsid: 500, correlId });
    // A message with a property, put as an MQRFH2 header the way JMS applications do.
    const folder = '<usr><colour>blue</colour></usr>';
    const header = Buffer.alloc(40);
    header.write('RFH ', 0, 'latin1');
    [2, 40 + folder.length, 546, 1208].forEach((n, i) => header.writeInt32LE(n, 4 + i * 4));
    header.write('MQSTR   ', 20, 'latin1');
    header.writeInt32LE(0, 28);
    header.writeInt32LE(1208, 32);
    header.writeInt32LE(folder.length, 36);
    const body = Buffer.concat([header, Buffer.from(folder), Buffer.from('with property')]);
    const out = openRaw(source, MQC.MQOO_OUTPUT);
    const md = Object.assign(new mq.MQMD(), { Format: MQC.MQFMT_RF_HEADER_2, Encoding: 546, CodedCharSetId: 1208, Priority: 3, CorrelId: Buffer.from(correlId, 'hex') });
    put(out, md, Object.assign(new mq.MQPMO(), { Options: MQC.MQPMO_NEW_MSG_ID | MQC.MQPMO_NO_SYNCPOINT }), body);
    close(out);

    const before = await mine(source, correlId);
    expect(before).toHaveLength(3);
    const gone = { msgId: newId(), correlId };
    expect(await qm.forwardMessages(source, [gone, ...before], target)).toBe(3);
    expect(await mine(source, correlId)).toEqual([]);

    const after = await mine(target, correlId);
    const same = (m: MessageSummary) => [m.msgId, m.length, m.format, m.priority, m.ccsid, m.preview];
    expect(after.map(same)).toEqual(before.map(same));
    expect((await qm.readBodies(target, after))[1]?.text).toBe(long);

    const input = openRaw(target, MQC.MQOO_BROWSE);
    const found = getGrowing(
      input,
      () => Object.assign(new mq.MQMD(), { MsgId: Buffer.from(after[2]?.msgId ?? '', 'hex') }),
      () => Object.assign(new mq.MQGMO(), { Options: MQC.MQGMO_BROWSE_FIRST | MQC.MQGMO_PROPERTIES_FORCE_MQRFH2, MatchOptions: MQC.MQMO_MATCH_MSG_ID }),
      4096,
    );
    close(input);
    expect(found.data.toString('latin1')).toContain('<colour>blue</colour>');
    expect(await qm.deleteMessages(target, after)).toBe(3);
  });

  it('moves nothing when one message cannot be put', async () => {
    // Holds messages of up to 1000 bytes: the first one fits, the second does not.
    const small = 'SYSTEM.DEFAULT.INITIATION.QUEUE';
    const correlId = newId();
    await qm.putMessages({ queue: source, texts: ['fits', 'x'.repeat(2000)], priority: 4, ccsid: 819, correlId });
    const messages = await mine(source, correlId);
    await expect(qm.forwardMessages(source, messages, small)).rejects.toMatchObject({ error: { reasonCode: 2030, message: expect.stringContaining('none was moved') } });
    expect(await mine(small, correlId)).toEqual([]);
    expect((await mine(source, correlId)).map((m) => m.msgId)).toEqual(messages.map((m) => m.msgId));

    await expect(qm.forwardMessages(source, messages, 'NO.SUCH.QUEUE')).rejects.toMatchObject({ error: { reasonCode: 2085 } });
    expect(await qm.deleteMessages(source, messages)).toBe(2);
  });
});
