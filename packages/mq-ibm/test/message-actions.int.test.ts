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
    expect(await qm.matchBodies(source, all, { text: 'ÉTÉ' })).toEqual([true, true, true, true, false, false, false]);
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

  /** The whole message with its MQMD, properties in an MQRFH2 header. */
  function readRaw(queue: string, message: MessageSummary | undefined) {
    if (!message) throw new Error('No message');
    const { msgId } = message;
    const input = openRaw(queue, MQC.MQOO_BROWSE);
    try {
      return getGrowing(
        input,
        () => Object.assign(new mq.MQMD(), { MsgId: Buffer.from(msgId, 'hex') }),
        () => Object.assign(new mq.MQGMO(), { Options: MQC.MQGMO_BROWSE_FIRST | MQC.MQGMO_PROPERTIES_FORCE_MQRFH2, MatchOptions: MQC.MQMO_MATCH_MSG_ID }),
        4096,
      );
    } finally {
      close(input);
    }
  }

  it('copies messages, also with the same IDs, and leaves the originals (MSG-041)', async () => {
    const correlId = newId();
    const msgId = newId();
    const out = openRaw(source, MQC.MQOO_OUTPUT);
    for (const text of ['twin 1', 'twin 2', 'twin 3']) {
      const md = Object.assign(new mq.MQMD(), { Format: MQC.MQFMT_STRING, CodedCharSetId: 1208, Priority: 4, MsgId: Buffer.from(msgId, 'hex'), CorrelId: Buffer.from(correlId, 'hex') });
      put(out, md, Object.assign(new mq.MQPMO(), { Options: MQC.MQPMO_NO_SYNCPOINT }), Buffer.from(text));
    }
    close(out);
    const long = 'y'.repeat(200_000);
    await qm.putMessages({ queue: source, texts: [long], priority: 4, ccsid: 819, correlId, properties: [{ name: 'colour', type: 'string', value: 'été' }] });
    const before = await mine(source, correlId);
    expect(before).toHaveLength(4);

    const twins = before.filter((m) => m.msgId === msgId).map((m, nth) => ({ ...m, nth }));
    const other = before.filter((m) => m.msgId !== msgId);
    expect(await qm.forwardMessages(source, [...twins, { msgId: newId(), correlId }, ...other, ...other.map((m) => ({ ...m, nth: 1 }))], target, true)).toBe(4);
    expect(await mine(source, correlId)).toEqual(before);
    const after = await mine(target, correlId);
    const same = (m: MessageSummary) => [m.msgId, m.length, m.format, m.priority, m.ccsid, m.preview];
    expect(after.map(same)).toEqual(before.map(same));
    expect(after.map((m) => m.preview?.slice(0, 6))).toEqual(['twin 1', 'twin 2', 'twin 3', 'yyyyyy']);
    expect(readRaw(target, after[3]).data.toString('utf8')).toContain('<colour>été</colour>');

    // Nothing is copied when one message does not fit.
    await expect(qm.forwardMessages(source, before, 'SYSTEM.DEFAULT.INITIATION.QUEUE', true)).rejects.toMatchObject({ error: { reasonCode: 2030 } });
    expect(await mine('SYSTEM.DEFAULT.INITIATION.QUEUE', correlId)).toEqual([]);
    expect(await qm.deleteMessages(source, before)).toBe(4);
    expect(await qm.deleteMessages(target, after)).toBe(4);
  });

  it('puts with the chosen options and properties (MSG-068, MSG-069)', async () => {
    const correlId = newId();
    const properties = [
      { name: 'colour', type: 'string', value: 'été <&>' },
      { name: 'count', type: 'i4', value: '42' },
      { name: 'big', type: 'i8', value: '9007199254740993' },
      { name: 'ratio', type: 'r8', value: '1.5' },
      { name: 'urgent', type: 'boolean', value: '1' },
    ] as const;
    const options = { priority: 4, ccsid: 500, correlId, format: 'MYFORMAT', persistence: 'persistent', expiry: 6000, type: 'request', replyToQueue: 'DEV.QUEUE.1', replyToQueueManager: 'OTHER' } as const;
    await qm.putMessages({ queue: source, texts: ['é', 'b'], ...options, format: 'MQSTR', properties: [...properties] });
    await qm.putMessages({ queue: source, texts: [], data: Uint8Array.of(0, 1, 255), ...options, persistence: 'notPersistent', type: 'reply' });
    await qm.putMessages({ queue: source, texts: [], data: Uint8Array.of(9), priority: 4, ccsid: 819, correlId });

    const all = await mine(source, correlId);
    // The header is not part of the message: programs without interest in properties do not see it.
    expect(all.map((m) => [m.preview, m.length, m.format, m.ccsid])).toEqual([
      ['é', 1, 'MQSTR', 500],
      ['b', 1, 'MQSTR', 500],
      [undefined, 3, 'MYFORMAT', 500],
      [undefined, 1, '', 819],
    ]);
    const [first, , third, last] = all.map((m) => readRaw(source, m));
    // What the Properties tab shows of them (MSG-036): the MQMD is that of the message, not of the header.
    const shown = await qm.readProperties(source, all[0] ?? { msgId: newId(), correlId });
    expect(shown?.properties).toEqual(properties.map((p) => (p.type === 'r8' ? { ...p, value: expect.stringMatching(/^1\.5/u) as string } : p)));
    const fields = new Map(shown?.descriptor.map((f) => [f.name, f]));
    expect(fields.get('Format')?.value).toBe('MQSTR');
    expect(fields.get('CCSID')?.value).toBe('500');
    expect(fields.get('Correlation ID')?.value).toBe(correlId.toUpperCase());
    expect(fields.get('Message type')).toMatchObject({ value: '1', meaning: 'MQMT_REQUEST' });
    expect(fields.get('Persistence')?.meaning).toBe('MQPER_PERSISTENT');
    expect(fields.get('Reply-to queue')?.value).toBe('DEV.QUEUE.1');
    expect(fields.get('Expiry')?.meaning).toMatch(/seconds left$/u);
    expect(fields.get('Report')).toMatchObject({ value: '0', meaning: 'MQRO_NONE' });
    expect((await qm.readProperties(source, all[3] ?? { msgId: newId(), correlId }))?.properties).toEqual([]);
    expect(await qm.readProperties(source, { msgId: newId(), correlId })).toBeNull();
    // Properties longer than the first read, before a long body.
    const long = { name: 'long', type: 'string', value: 'é'.repeat(50_000) } as const;
    const longId = newId();
    await qm.putMessages({ queue: source, texts: ['z'.repeat(300_000)], priority: 4, ccsid: 819, correlId: longId, properties: [long] });
    const longs = await mine(source, longId);
    expect((await qm.readProperties(source, longs[0] ?? { msgId: newId(), correlId }))?.properties).toEqual([long]);
    expect(await qm.deleteMessages(source, longs)).toBe(1);
    const header = first?.data.toString('utf8');
    expect(header).toMatch(/<colour>été &lt;&amp;(?:&gt;|>)<\/colour>/u);
    expect(header).toMatch(/<count dt=['"]i4['"]>42</u);
    expect(header).toMatch(/<big dt=['"]i8['"]>9007199254740993</u);
    expect(header).toMatch(/<ratio dt=['"]r8['"]>1\.5/u);
    expect(header).toMatch(/<urgent dt=['"]boolean['"]>1</u);
    expect(first?.md).toMatchObject({ Persistence: MQC.MQPER_PERSISTENT, MsgType: MQC.MQMT_REQUEST, ReplyToQ: 'DEV.QUEUE.1', ReplyToQMgr: 'OTHER' });
    expect(first?.md.Expiry).toBeGreaterThan(5000);
    expect(first?.md.Expiry).toBeLessThanOrEqual(6000);
    expect(third?.md).toMatchObject({ Persistence: MQC.MQPER_NOT_PERSISTENT, MsgType: MQC.MQMT_REPLY });
    expect([...(third?.data ?? [])]).toEqual([0, 1, 255]);
    expect(last?.md).toMatchObject({ MsgType: MQC.MQMT_DATAGRAM, Expiry: MQC.MQEI_UNLIMITED });
    expect(await qm.deleteMessages(source, all)).toBe(4);
  });

  it('moves nothing when one message cannot be put', async () => {
    // Holds messages of up to 1000 bytes: the first one fits, the second does not.
    const small = 'SYSTEM.DEFAULT.INITIATION.QUEUE';
    const correlId = newId();
    await qm.putMessages({ queue: source, texts: ['fits', 'x'.repeat(2000)], priority: 4, ccsid: 819, correlId });
    const messages = await mine(source, correlId);
    await expect(qm.forwardMessages(source, messages, small)).rejects.toMatchObject({ error: { reasonCode: 2030, message: 'Cannot forward the messages' } });
    expect(await mine(small, correlId)).toEqual([]);
    expect((await mine(source, correlId)).map((m) => m.msgId)).toEqual(messages.map((m) => m.msgId));

    await expect(qm.forwardMessages(source, messages, 'NO.SUCH.QUEUE')).rejects.toMatchObject({ error: { reasonCode: 2085 } });
    expect(await qm.deleteMessages(source, messages)).toBe(2);
  });
});
