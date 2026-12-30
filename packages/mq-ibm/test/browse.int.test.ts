/** Browsing against the developer container. Test messages expire after a minute, so nothing needs cleaning up. */
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BrowseChunk, BrowseRequest, ConnectionParams, MessagePosition, MessageSummary } from '@mqx/mq-core';
import { openForBrowse } from '../src/browse.ts';
import { IbmQueueManagerConnection } from '../src/index.ts';
import { close, connect, disconnect, get, MQC, mq, open, put, type HConn, type HObj } from '../src/mqi.ts';

const host = process.env['MQX_IT_HOST'];
const queue = 'DEV.QUEUE.2';
const marker = randomUUID();

describe.runIf(host)('browsing', () => {
  let qm: IbmQueueManagerConnection;
  let raw: HConn;
  const password = process.env['MQX_IT_ADMIN_PASSWORD'] ?? '';
  const name = process.env['MQX_IT_QM'] ?? 'QM1';
  const params: ConnectionParams = { kind: 'remote', queueManager: name, host: host ?? '', port: 1414, channel: 'DEV.ADMIN.SVRCONN', userId: 'admin', password };

  function send(body: Buffer, set: Partial<mq.MQMD> = {}, newId = true): Buffer {
    const od = new mq.MQOD();
    od.ObjectName = queue;
    const hObj = open(raw, od, MQC.MQOO_OUTPUT);
    const md = Object.assign(new mq.MQMD(), { Format: MQC.MQFMT_STRING, CodedCharSetId: 1208, Priority: 4, Expiry: 600 }, set);
    const pmo = new mq.MQPMO();
    pmo.Options = MQC.MQPMO_NO_SYNCPOINT | (newId ? MQC.MQPMO_NEW_MSG_ID : 0);
    put(hObj, md, pmo, body);
    close(hObj);
    return Buffer.from(md.MsgId);
  }

  function remove(msgId: Buffer): void {
    const od = new mq.MQOD();
    od.ObjectName = queue;
    const hObj = open(raw, od, MQC.MQOO_INPUT_SHARED);
    const md = new mq.MQMD();
    md.MsgId = msgId;
    const gmo = new mq.MQGMO();
    gmo.Options = MQC.MQGMO_NO_WAIT | MQC.MQGMO_NO_SYNCPOINT | MQC.MQGMO_ACCEPT_TRUNCATED_MSG;
    gmo.MatchOptions = MQC.MQMO_MATCH_MSG_ID;
    get(hObj, md, gmo, Buffer.alloc(0));
    close(hObj);
  }

  async function browseAll(request: BrowseRequest, max = 100): Promise<{ messages: MessageSummary[]; chunks: BrowseChunk[] }> {
    const id = await qm.startBrowse(request);
    const chunks: BrowseChunk[] = [];
    do chunks.push(await qm.browseNext(id, max));
    while (!chunks.at(-1)?.end);
    return { messages: chunks.flatMap((c) => c.messages), chunks };
  }

  beforeAll(async () => {
    qm = await IbmQueueManagerConnection.connect(params);
    const cno = new mq.MQCNO();
    cno.Options = MQC.MQCNO_CLIENT_BINDING;
    const cd = new mq.MQCD();
    cd.ConnectionName = `${host}(1414)`;
    cd.ChannelName = 'DEV.ADMIN.SVRCONN';
    cno.ClientConn = cd;
    const csp = new mq.MQCSP();
    csp.UserId = 'admin';
    csp.Password = password;
    cno.SecurityParms = csp;
    raw = connect(name, cno);
  });

  afterAll(async () => {
    await qm?.disconnect();
    if (raw) disconnect(raw);
  });

  it('finds text far into long messages, and reports the MQMD', async () => {
    const id = send(Buffer.from(`${'x'.repeat(200_000)} END-${marker}`), { Priority: 7, CorrelId: Buffer.alloc(24, 0xab) });
    const { messages } = await browseAll({ queue, criteria: { text: `end-${marker}`, priority: 7 } });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ msgId: id.toString('hex'), correlId: 'ab'.repeat(24), length: 200_041, format: 'MQSTR', priority: 7, ccsid: 1208 });
    expect(messages[0]?.preview).toBe('x'.repeat(200));
    expect(Math.abs((messages[0]?.putTime ?? 0) - Date.now())).toBeLessThan(120_000);

    const key = messages[0] ?? { msgId: '', correlId: '' };
    const whole = await qm.readMessage(queue, key, 10_000_000);
    expect(whole?.text?.endsWith(marker)).toBe(true);
    const part = await qm.readMessage(queue, key, 100);
    expect(part).toMatchObject({ length: 200_041, text: 'x'.repeat(100) });
    expect(part?.data.byteLength).toBe(100);
  });

  it('finds bytes in IDs and in bodies, and reads the other fields (MSG-011, MSG-028)', async () => {
    const mark = Buffer.from(marker.replaceAll('-', '').slice(0, 16), 'hex');
    const correlId = Buffer.concat([Buffer.alloc(8, 1), mark, Buffer.alloc(8, 2)]);
    const id = send(Buffer.concat([Buffer.alloc(150_000, 0x40), mark]), { CorrelId: correlId, Format: MQC.MQFMT_NONE, Persistence: 1, MsgType: MQC.MQMT_REPLY, ReplyToQ: 'SOME.QUEUE', Feedback: 2051 }).toString('hex');
    const digits = mark.toString('hex');
    for (const where of ['correlId', 'data'] as const) {
      const { messages } = await browseAll({ queue, criteria: { hex: { in: where, digits } } });
      expect(messages.map((m) => m.msgId)).toEqual([id]);
      expect(messages[0]).toMatchObject({ persistent: true, msgType: 2, replyToQueue: 'SOME.QUEUE', feedback: 'MQRC_PUT_INHIBITED', backoutCount: 0, userId: expect.any(String), putApplType: expect.stringMatching(/^MQAT_/u) });
      expect(messages[0]?.expiry).toBeGreaterThan(0);
    }
    expect((await browseAll({ queue, criteria: { hex: { in: 'groupId', digits } } })).messages).toEqual([]);
    const key = { msgId: id, correlId: correlId.toString('hex') };
    expect(await qm.matchBodies(queue, [key, { ...key, correlId: 'ff'.repeat(24) }], { hex: digits })).toEqual([true, null]);
    expect(await qm.matchBodies(queue, [key], { hex: `${digits}00` })).toEqual([false]);
  });

  it('decodes EBCDIC and UTF-16, and never excludes messages without text', async () => {
    const from = Date.now() - 5000;
    const ids = [
      send(Buffer.from([0xc8, 0x85, 0x93, 0x93, 0x96]), { CodedCharSetId: 500 }),
      send(Buffer.from('Hello', 'utf16le'), { CodedCharSetId: 1200, Encoding: 546 }),
      send(Buffer.from([1, 2, 3]), { Format: MQC.MQFMT_NONE }),
    ].map((b) => b.toString('hex'));
    const { messages } = await browseAll({ queue, criteria: { text: '^hello$', from } });
    const mine = messages.filter((m) => ids.includes(m.msgId));
    expect(mine.map((m) => m.preview)).toEqual(['Hello', 'Hello', undefined]);
    expect((await qm.readMessage(queue, mine[2] ?? { msgId: '', correlId: '' }, 100))?.data).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('finds accented text written in DOS and Windows code pages (MSG-052)', async () => {
    const from = Date.now() - 5000;
    const ids = [
      send(Buffer.from([0x82, 0x74, 0x82]), { CodedCharSetId: 850 }),
      send(Buffer.from([0x82, 0x74, 0x82]), { CodedCharSetId: 437 }),
      send(Buffer.from([0xe9, 0x74, 0xe9]), { CodedCharSetId: 5348 }),
    ].map((b) => b.toString('hex'));
    const { messages } = await browseAll({ queue, criteria: { text: '^été$', from } });
    expect(messages.filter((m) => ids.includes(m.msgId)).map((m) => m.preview)).toEqual(['été', 'été', 'été']);
  });

  it('continues after the last message, and restarts from the top when it is gone (MSG-022)', async () => {
    const ids = [0, 1, 2, 3].map((n) => send(Buffer.from(`${n} ${marker}`)));
    const all = (await browseAll({ queue, criteria: {} })).messages;
    expect(all.map((m) => m.index)).toEqual(all.map((_, i) => i + 1));
    const second = all.find((m) => m.msgId === ids[1]?.toString('hex'));
    const rest = await browseAll({ queue, criteria: {}, after: second }, 1); // one message per chunk
    expect(rest.messages).toEqual(all.slice(second?.index));
    expect(rest.chunks[0]?.restarted).toBe(false);

    remove(ids[1] ?? Buffer.alloc(24));
    const again = await browseAll({ queue, criteria: {}, after: second });
    expect(again.chunks[0]?.restarted).toBe(true);
    expect(again.messages[0]?.index).toBe(1);
    expect(await qm.readMessage(queue, second ?? { msgId: '', correlId: '' }, 100)).toBeNull();
  });

  it('continues after the last one read of messages with the same IDs, also after a reconnect (MSG-022)', async () => {
    const MsgId = randomBytes(24);
    const texts = ['1', '2', '3', '4'].map((n) => `twin ${n} ${marker}`);
    for (const text of texts) send(Buffer.from(text), { MsgId }, false);
    const all = (await browseAll({ queue, criteria: {} })).messages;
    const twins = all.filter((m) => m.msgId === MsgId.toString('hex'));
    expect(twins.map((m) => m.preview)).toEqual(texts);
    for (const after of twins) {
      const rest = await browseAll({ queue, criteria: {}, after });
      expect(rest.messages).toEqual(all.slice(after.index));
      expect(rest.chunks[0]?.restarted).toBe(false);
    }

    const id = await qm.startBrowse({ queue, criteria: {} });
    const found = (await qm.browseNext(id, (twins[1]?.index ?? 0))).messages;
    disconnect((qm as unknown as { session: { hConn: HConn } }).session.hConn);
    const after = await qm.browseNext(id, 1000);
    expect(after.restarted).toBe(false);
    expect([...found, ...after.messages]).toEqual(all);
    await qm.stopBrowse(id);
  });

  it('misses no message when the connection breaks in the middle of a chunk (CON-060)', async () => {
    for (const n of [1, 2, 3, 4, 5]) send(Buffer.from(`${n} ${marker}`));
    const ids = (await browseAll({ queue, criteria: {} })).messages.map((m) => `${m.index} ${m.msgId}`);
    let read = 0;
    const criteria = {
      /** Looked at for each message. */
      get priority() {
        if (++read === 3) disconnect((qm as unknown as { session: { hConn: HConn } }).session.hConn);
        return undefined;
      },
    };
    const { messages, chunks } = await browseAll({ queue, criteria }, 1000);
    expect(read).toBeGreaterThan(ids.length); // some were read a second time
    expect(messages.map((m) => `${m.index} ${m.msgId}`)).toEqual(ids);
    expect(chunks.some((c) => c.restarted)).toBe(false);
  });

  it('gives no message twice when the MQ client reconnects by itself (CON-053)', async () => {
    const MsgId = randomBytes(24);
    send(Buffer.from(`one ${marker}`));
    for (const n of [1, 2, 3]) send(Buffer.from(`same ID ${n} ${marker}`), { MsgId }, false);
    send(Buffer.from(`last ${marker}`));
    /** Without the time left, which goes down meanwhile. */
    const fixed = (messages: MessageSummary[]) => messages.map(({ expiry: _, ...m }) => m);
    const all = (await browseAll({ queue, criteria: {} })).messages;
    const own = await IbmQueueManagerConnection.connect({ ...params, reconnect: true });
    const { browses } = own as unknown as { browses: Map<number, { last: MessagePosition; handle: { hConn: HConn; hObj: HObj } }> };
    const cursor = (id: number) => browses.get(id) ?? expect.fail('no cursor');
    /** What such a client does unseen: the queue is open again, and the cursor is not on a message. */
    const reconnect = (id: number) => (cursor(id).handle.hObj = openForBrowse(cursor(id).handle.hConn, queue));
    try {
      const rest = async (id: number) => {
        const found: MessageSummary[] = [];
        for (let end = false; !end; ) {
          const chunk = await own.browseNext(id, 2);
          if (chunk.restarted) found.length = 0;
          found.push(...chunk.messages);
          end = chunk.end;
        }
        return found;
      };
      expect(fixed(await rest(await own.startBrowse({ queue, criteria: {} })))).toEqual(fixed(all));
      for (const read of [1, all.length - 3, all.length - 1]) {
        const id = await own.startBrowse({ queue, criteria: {} });
        const found = (await own.browseNext(id, read)).messages;
        reconnect(id);
        expect(fixed([...found, ...(await rest(id))])).toEqual(fixed(all));
      }
      // Also when it reads on after an earlier browse.
      const next = await own.startBrowse({ queue, criteria: {}, after: all[2] });
      reconnect(next);
      expect(fixed(await rest(next))).toEqual(fixed(all.slice(3)));
      // After a restart of the queue manager the tokens are others, so the last message is not found: from the top.
      const id = await own.startBrowse({ queue, criteria: {} });
      await own.browseNext(id, 3);
      reconnect(id);
      cursor(id).last.token = 'f'.repeat(32);
      expect(fixed(await rest(id))).toEqual(fixed(all));
    } finally {
      await own.disconnect();
    }
  });

  it('reports a queue that cannot be browsed', async () => {
    await expect(qm.startBrowse({ queue: 'NO.SUCH.QUEUE', criteria: {} })).rejects.toMatchObject({ error: { reasonCode: 2085, details: { Queue: 'NO.SUCH.QUEUE' } } });
  });
});
