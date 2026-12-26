/** Whole messages for dumps, against the developer container. Works on its own messages only and removes them. */
import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { MessageKey, MessageSummary, RawMessage, UnloadSession } from '@mqx/mq-core';
import { IbmQueueManagerConnection } from '../src/index.ts';

const host = process.env['MQX_IT_HOST'];
const source = 'DEV.QUEUE.2';
const target = 'DEV.QUEUE.3';

const bytes = (text: string, length: number, pad = ' ') => new Uint8Array(Buffer.from(text.padEnd(length, pad), 'latin1'));
const hex = (b: Uint8Array | undefined) => Buffer.from(b ?? []).toString('hex');
const text = (b: Uint8Array | undefined) => Buffer.from(b ?? []).toString('latin1');

describe.runIf(host)('unload and load', () => {
  let qm: IbmQueueManagerConnection;
  const ids: string[] = [];
  const newId = () => {
    const id = randomBytes(24).toString('hex');
    ids.push(id);
    return id;
  };

  async function mine(queue: string, correlId: string): Promise<MessageSummary[]> {
    const id = await qm.startBrowse({ queue, criteria: {} });
    const found: MessageSummary[] = [];
    for (;;) {
      const chunk = await qm.browseNext(id, 500);
      found.push(...chunk.messages.filter((m) => m.correlId === correlId));
      if (chunk.end) return found;
    }
  }
  function readAll(session: UnloadSession) {
    const found: (RawMessage & { converted: boolean })[] = [];
    for (let m = session.read(); m; m = session.read()) found.push(m);
    return found;
  }
  async function unload(queue: string, keys: readonly MessageKey[], convert?: { ccsid: number; encoding: number }) {
    const session = await qm.openUnload({ queue, keys, remove: false, transaction: false, convert });
    try {
      return readAll(session);
    } finally {
      session.close();
    }
  }
  async function load(queue: string, messages: RawMessage[], context: 'all' | 'identity' | 'default' | 'none' = 'all') {
    const session = await qm.openLoad({ queue, context, transaction: true });
    for (const m of messages) session.put(m);
    session.commit();
    session.close();
  }

  beforeAll(async () => {
    const password = process.env['MQX_IT_ADMIN_PASSWORD'] ?? '';
    const name = process.env['MQX_IT_QM'] ?? 'QM1';
    qm = await IbmQueueManagerConnection.connect({ kind: 'remote', queueManager: name, host: host ?? '', port: 1414, channel: 'DEV.ADMIN.SVRCONN', userId: 'admin', password });
  });
  afterEach(async () => {
    // Only after a failure is there something left.
    for (const queue of [source, target]) for (const id of ids) await qm.deleteMessages(queue, await mine(queue, id));
    ids.length = 0;
  });
  afterAll(() => qm?.disconnect());

  const special = (correlId: string): RawMessage => ({
    md: {
      report: 64, // MQRO_PASS_CORREL_ID
      msgType: 65536,
      expiry: 6000,
      feedback: 65600,
      encoding: 785,
      ccsid: 500,
      format: bytes('MYFORMAT', 8),
      priority: 7,
      persistence: 1,
      msgId: new Uint8Array(randomBytes(24)),
      correlId: new Uint8Array(Buffer.from(correlId, 'hex')),
      replyToQ: bytes('REPLY.Q', 48),
      replyToQMgr: bytes('OTHER', 48),
      userId: bytes('someone', 12),
      accountingToken: new Uint8Array(randomBytes(32)),
      applIdentityData: bytes('identity data', 32),
      putApplType: 11,
      putApplName: bytes('a program', 28),
      putDate: bytes('20200229', 8),
      putTime: bytes('23595999', 8),
      applOriginData: bytes('orig', 4),
    },
    body: new Uint8Array(randomBytes(200_000)),
  });

  it('keeps every field and byte, with all context', async () => {
    const correlId = newId();
    const original = special(correlId);
    await load(source, [original, { md: { correlId: original.md.correlId ?? new Uint8Array(24) }, body: new Uint8Array(0) }]);
    const keys = await mine(source, correlId);
    const [copy, empty] = await unload(source, keys);
    const { expiry, ...md } = copy?.md ?? {};
    expect(md).toMatchObject(Object.fromEntries(Object.entries(original.md).filter(([k]) => k !== 'expiry').map(([k, v]) => [k, typeof v === 'number' ? v : Buffer.from(v)])));
    expect(expiry).toBeGreaterThan(5000);
    expect(hex(copy?.body) === hex(original.body)).toBe(true);
    expect(copy?.converted).toBe(true);
    expect(empty?.body).toHaveLength(0);
    expect(empty?.md).toMatchObject({ msgType: 8, expiry: -1, msgSeqNumber: 1, offset: 0, originalLength: -1 });
    expect(await qm.deleteMessages(source, keys)).toBe(2);
  });

  it('keeps descriptor texts that are not plain ASCII, and shows them (MQO-005, DMP-010)', async () => {
    const correlId = newId();
    const binary = Uint8Array.from({ length: 32 }, (_, i) => 0x80 + i);
    const original = special(correlId);
    Object.assign(original.md, { putApplName: new Uint8Array(Buffer.from('prog-é€'.padEnd(25))), applIdentityData: binary, applOriginData: new Uint8Array([32, 0xff, 0xa0, 32]) });
    await load(source, [original]);
    const keys = await mine(source, correlId);
    expect(keys.map((m) => m.putApplName)).toEqual(['prog-é€']);
    const properties = await qm.readProperties(source, keys[0] as MessageKey);
    expect(properties?.descriptor.find((f) => f.name === 'Put application')?.value).toBe('prog-é€');
    const [copy] = await unload(source, keys);
    expect(hex(copy?.md.putApplName)).toBe(hex(original.md.putApplName));
    expect(hex(copy?.md.applIdentityData)).toBe(hex(binary));
    expect(hex(copy?.md.applOriginData)).toBe('20ffa020');
    expect(await qm.deleteMessages(source, keys)).toBe(1);
  });

  it('takes only what the context allows from the message', async () => {
    const correlId = newId();
    for (const context of ['identity', 'default', 'none'] as const) await load(source, [special(correlId)], context);
    const keys = await mine(source, correlId);
    const found = await unload(source, keys);
    expect(found.map(({ md }) => [text(md.applIdentityData).trim(), text(md.userId).trim(), text(md.putDate).trim() === '20200229'])).toEqual([
      ['identity data', 'someone', false],
      ['', expect.not.stringMatching(/^(someone)?$/u), false],
      ['', '', false],
    ]);
    expect(found.every(({ md }) => text(md.replyToQ).trim() === 'REPLY.Q')).toBe(true);
    await qm.deleteMessages(source, keys);
  });

  it('removes messages when committed, and puts them back otherwise', async () => {
    const correlId = newId();
    await qm.putMessages({ queue: source, texts: ['a', 'b', 'c'], priority: 4, ccsid: 819, correlId });
    const keys = await mine(source, correlId);
    const session = await qm.openUnload({ queue: source, keys, remove: true, transaction: true });
    expect(text(session.read()?.body)).toBe('a');
    expect(session.remove()).toBe(true);
    session.commit();
    expect(text(session.read()?.body)).toBe('b');
    expect(session.remove()).toBe(true);
    // Another program takes the next one between reading and removing it.
    expect(text(session.read()?.body)).toBe('c');
    expect(await qm.deleteMessages(source, keys.slice(2))).toBe(1);
    expect(session.remove()).toBe(false);
    expect(session.read()).toBeUndefined();
    session.close();
    expect((await mine(source, correlId)).map((m) => m.preview)).toEqual(['b']);

    const direct = await qm.openUnload({ queue: source, keys: keys.slice(1, 2), remove: true, transaction: false });
    direct.read();
    expect(direct.remove()).toBe(true);
    direct.close();
    expect(await mine(source, correlId)).toEqual([]);
  });

  it('finds chosen messages in any order, also with the same IDs, and reads a whole queue', async () => {
    const correlId = newId();
    const twin = special(correlId);
    await load(target, [twin, { ...twin, body: bytes('second', 6) }]);
    await qm.putMessages({ queue: target, texts: ['last'], priority: 0, ccsid: 819, correlId });
    const keys = await mine(target, correlId);
    const gone: MessageKey = { msgId: newId(), correlId };
    const found = await unload(target, ([...keys].reverse() as MessageKey[]).toSpliced(1, 0, gone));
    expect(found.map((m) => m.body.length)).toEqual([4, 200_000, 6]);

    const session = await qm.openUnload({ queue: target, remove: false, transaction: false });
    expect(readAll(session).filter((m) => hex(m.md.correlId) === correlId).map((m) => m.body.length)).toEqual([200_000, 6, 4]);
    session.close();
    expect(await qm.deleteMessages(target, keys)).toBe(3);
  });

  it('reads and removes only messages with a correlation or group ID (DMP-033)', async () => {
    const [one, two] = [newId(), newId()];
    const group = randomBytes(24).toString('hex');
    const inGroup = (correlId: string, n: number): RawMessage => ({
      md: { correlId: new Uint8Array(Buffer.from(correlId, 'hex')), groupId: new Uint8Array(Buffer.from(group, 'hex')), msgSeqNumber: n, msgFlags: 8 },
      body: bytes(`group ${n}`, 7),
    });
    await load(source, [inGroup(one, 1), inGroup(two, 2)]);
    await qm.putMessages({ queue: source, texts: ['alone'], priority: 4, ccsid: 819, correlId: one });
    const read = async (filter: { correlId?: string; groupId?: string }, remove = false) => {
      const session = await qm.openUnload({ queue: source, filter, remove, transaction: false });
      const found: string[] = [];
      for (let m = session.read(); m; m = session.read()) {
        found.push(text(m.body));
        if (remove) expect(session.remove()).toBe(true);
      }
      session.close();
      return found.sort();
    };
    expect(await read({ correlId: one })).toEqual(['alone', 'group 1']);
    expect(await read({ groupId: group })).toEqual(['group 1', 'group 2']);
    expect(await read({ correlId: two, groupId: group })).toEqual(['group 2']);
    expect(await read({ correlId: newId() })).toEqual([]);
    expect(await read({ groupId: group }, true)).toEqual(['group 1', 'group 2']);
    expect((await mine(source, one)).map((m) => m.preview)).toEqual(['alone']);
    expect(await qm.deleteMessages(source, await mine(source, one))).toBe(1);
  });

  it('converts text, tells when it cannot, and goes on', async () => {
    const correlId = newId();
    const long = 'é'.repeat(60_000); // grows from 60 000 to 120 000 bytes
    await qm.putMessages({ queue: source, texts: ['été', long], priority: 4, ccsid: 500, correlId });
    const odd = special(correlId);
    await load(source, [odd]);
    await qm.putMessages({ queue: source, texts: ['fin'], priority: 0, ccsid: 819, correlId });
    const keys = await mine(source, correlId);
    const found = await unload(source, keys, { ccsid: 1208, encoding: 546 });
    const byLength = new Map(found.map((m) => [m.body.length, m]));
    expect(Buffer.from(byLength.get(5)?.body ?? []).toString('utf8')).toBe('été');
    expect(Buffer.from(byLength.get(120_000)?.body ?? []).toString('utf8') === long).toBe(true);
    expect(byLength.get(3)?.md.ccsid).toBe(1208);
    expect(byLength.get(200_000)).toMatchObject({ converted: false, md: { ccsid: 500, encoding: 785 } });
    expect(found.filter((m) => m.converted)).toHaveLength(3);
    expect(await qm.deleteMessages(source, keys)).toBe(4);
  });

  it('does not disturb the unit of work of another session, and reports errors with the reason', async () => {
    const correlId = newId();
    const session = await qm.openLoad({ queue: source, context: 'default', transaction: true });
    session.put(special(correlId));
    await qm.putMessages({ queue: target, texts: ['x'], priority: 4, ccsid: 819, correlId });
    expect(await qm.forwardMessages(target, await mine(target, correlId), source)).toBe(1); // commits
    session.close(); // without a commit
    const left = await mine(source, correlId);
    expect(left.map((m) => m.preview)).toEqual(['x']);
    await qm.deleteMessages(source, left);

    await expect(qm.openLoad({ queue: 'NO.SUCH.QUEUE', context: 'all', transaction: true })).rejects.toMatchObject({ error: { reasonCode: 2085, message: 'Cannot load the messages' } });
    await expect(qm.openUnload({ queue: 'NO.SUCH.QUEUE', remove: false, transaction: false })).rejects.toMatchObject({ error: { reasonCode: 2085 } });
    const small = await qm.openLoad({ queue: 'SYSTEM.DEFAULT.INITIATION.QUEUE', context: 'default', transaction: true });
    expect(() => small.put(special(correlId))).toThrow(expect.objectContaining({ error: expect.objectContaining({ reasonCode: 2030 }) }));
    small.close();
  });
});
