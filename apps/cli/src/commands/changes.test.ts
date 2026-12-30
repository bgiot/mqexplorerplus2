import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ChannelRow, MessageKey, MessageSummary, QueueManagerConnection, QueueRow } from '@mqx/mq-core';
import { readCommandLine } from '../command-line.ts';
import { CommandError, EXIT, failure, toCommandError } from '../errors.ts';
import { readOptions, type Environment } from '../options.ts';
import { Output } from '../output.ts';
import { messageChangeCommands, readPutOptions, readProperty } from './message-changes.ts';

const id = (n: number): string => n.toString(16).padStart(2, '0').repeat(24);

interface Message {
  id: string;
  text?: string;
  token?: string;
}

/** A queue manager with queues of messages, that keeps a list of the changes. */
class FakeManager {
  readonly calls: string[] = [];
  readonly info = { name: 'QM1', channel: 'OWN' };
  /** Deletes this many messages, then the queue refuses. */
  deletes = Infinity;
  /** The connection breaks after this many messages, and the last one read is gone: browsing starts again. */
  breaksAt = 0;
  private readonly browses = new Map<number, { queue: string; text: RegExp | undefined; hex: string | undefined; at: number }>();
  constructor(
    readonly queues: Record<string, Message[]>,
    readonly rows: Record<string, Partial<QueueRow> | Partial<ChannelRow>> = {},
    readonly failing: Record<string, number> = {},
  ) {}
  startBrowse: QueueManagerConnection['startBrowse'] = ({ queue, criteria }) => {
    this.browses.set(this.browses.size + 1, { queue, text: criteria.text === undefined ? undefined : new RegExp(criteria.text, 'iu'), hex: criteria.hex?.digits, at: 0 });
    return Promise.resolve(this.browses.size);
  };
  browseNext: QueueManagerConnection['browseNext'] = (browse, max) => {
    const b = this.browses.get(browse);
    if (!b) throw new Error('No browse');
    const all = this.queues[b.queue] ?? [];
    const restarted = this.breaksAt > 0 && b.at >= this.breaksAt;
    if (restarted) [b.at, this.breaksAt] = [0, 0];
    const part = all.slice(b.at, b.at + max).map((m, i) => ({ index: b.at + i + 1, msgId: m.id, correlId: id(0), ...(m.token === undefined ? {} : { token: m.token }), ...(m.text === undefined ? {} : { preview: m.text }) }) as MessageSummary);
    b.at += part.length;
    const messages = part.filter((m) => (!b.text || m.preview === undefined || b.text.test(m.preview)) && (!b.hex || m.msgId.includes(b.hex)));
    return Promise.resolve({ messages, browsed: part.length, end: b.at >= all.length, restarted });
  };
  stopBrowse = () => Promise.resolve();
  readBodies: QueueManagerConnection['readBodies'] = (_queue, keys) => Promise.resolve(keys.map(() => ({ data: new Uint8Array(), length: 0, text: 'x' })));
  private take(queue: string, wanted: MessageKey): Message[] {
    const all = this.queues[queue] ?? [];
    const at = all.findIndex((m) => m.id === wanted.msgId && m.token === wanted.token);
    return at === -1 ? [] : all.splice(at, 1);
  }
  deleteMessages: QueueManagerConnection['deleteMessages'] = (queue, keys) => {
    this.calls.push(`delete ${keys.length}`);
    const done = keys.slice(0, this.deletes).flatMap((k) => this.take(queue, k)).length;
    this.deletes -= done;
    if (done < keys.length && this.deletes === 0) return Promise.reject(Object.assign(new Error(), { error: { message: 'Cannot delete', reasonCode: 2016, details: { Deleted: String(done) } } }));
    return Promise.resolve(done);
  };
  forwardMessages: QueueManagerConnection['forwardMessages'] = (queue, keys, destination, copy) => {
    this.calls.push(`${copy ? 'copy' : 'move'} ${keys.length}`);
    const found = copy ? keys.flatMap((k) => (this.queues[queue] ?? []).filter((m) => m.id === k.msgId && m.token === k.token)) : keys.flatMap((k) => this.take(queue, k));
    (this.queues[destination] ??= []).push(...found);
    return Promise.resolve(found.length);
  };
  private readonly describe = (names: readonly string[]) => Promise.resolve(names.map((name) => ({ name, ...(this.rows[name] ?? { deleted: true }) })));
  describeQueues = this.describe;
  describeChannels = this.describe;
  private change(what: string, name: string): Promise<void> {
    this.calls.push(what);
    const reasonCode = this.failing[name];
    return reasonCode === undefined ? Promise.resolve() : Promise.reject(new CommandError({ message: 'No', reasonCode, details: {} }));
  }
  changeQueue: QueueManagerConnection['changeQueue'] = (name, change) => this.change(`${name} ${JSON.stringify(change)}`, name);
  changeChannel: QueueManagerConnection['changeChannel'] = (name, change) => this.change(`${name} ${JSON.stringify(change)}`, name);
  emptyQueue: QueueManagerConnection['emptyQueue'] = (name) => {
    const deleted = (this.queues[name] ?? []).splice(0, 2).length;
    return this.change(`empty ${name}`, name).then(
      () => ({ deleted, empty: (this.queues[name] ?? []).length === 0 }),
      (e: unknown) => {
        if (e instanceof CommandError) e.error.details['Deleted'] = String(deleted);
        throw e;
      },
    );
  };
}

interface Outcome {
  code: number;
  out: string;
  err: string;
  asked: string[];
}

async function run(qm: FakeManager, args: string[], { answer, stopAfter = Infinity, env = {} }: { answer?: boolean; stopAfter?: number; env?: Environment } = {}): Promise<Outcome> {
  const request = readCommandLine([...args, '--qm', 'QM1', '--host', 'h', '--channel', 'C'], '1', env, answer !== undefined);
  if (request.kind !== 'command') throw new Error('No command');
  const outcome: Outcome = { code: 0, out: '', err: '', asked: [] };
  const sink = (to: 'out' | 'err') => ({ terminal: false, write: (t: string | Uint8Array) => Promise.resolve(void (outcome[to] += String(t))) });
  const out = new Output(request.json, sink('out'), sink('err'));
  let pauses = 0;
  try {
    await request.run({
      qm: qm as unknown as QueueManagerConnection,
      out,
      pause: () => (pauses++ < stopAfter ? Promise.resolve() : Promise.reject(failure('Stopped', EXIT.interrupted))),
      ask: (question) => {
        outcome.asked.push(question);
        return Promise.resolve(answer === true);
      },
    });
  } catch (e) {
    const error = toCommandError(e);
    await out.error(error.error);
    outcome.code = error.exitCode;
  }
  return outcome;
}

const orders = () => new FakeManager({ Q: [{ id: id(1), text: 'order 1' }, { id: id(2), text: 'invoice' }, { id: id(3) }, { id: id(4), text: 'order 2' }] });
const left = (qm: FakeManager, queue = 'Q') => (qm.queues[queue] ?? []).map((m) => m.text ?? '-');

describe('messages delete, move and copy (CLI-040 to CLI-046)', () => {
  it('asks first, and a no changes nothing', async () => {
    const qm = orders();
    const no = await run(qm, ['messages', 'delete', 'Q', '--text', 'order'], { answer: false });
    expect(no).toMatchObject({ code: 1, out: '', asked: ['Going to delete 2 message(s) from Q on QM1. Go on?'] });
    expect(no.err).toContain('Nothing was changed');
    expect(qm.calls).toEqual([]);
    expect(await run(qm, ['messages', 'delete', 'Q', '--text', 'order'], { answer: true })).toMatchObject({ code: 0, out: '2 message(s) deleted\n' });
    expect(left(qm)).toEqual(['invoice', '-']);
  });

  it('leaves messages without text alone, and says so', async () => {
    const qm = orders();
    const { err, out } = await run(qm, ['messages', 'delete', 'Q', '--text', 'order', '--yes', '--json']);
    expect(JSON.parse(out)).toEqual({ queue: 'Q', deleted: 2, missed: 0, leftOut: 1 });
    expect(err).toBe('');
    expect((await run(orders(), ['messages', 'delete', 'Q', '--text', 'order', '--yes'])).err).toContain('1 message(s) without a text');
  });

  it('changes nothing in a dry run, even with --yes', async () => {
    const qm = orders();
    const text = await run(qm, ['messages', 'move', 'Q', 'D', '--all', '--dry-run', '--yes']);
    expect(text.out).toContain('Would move 4 message(s) from Q to D. Nothing was changed.');
    expect(text.out).toContain(id(4));
    const json = await run(qm, ['messages', 'delete', 'Q', id(2), '--json'], { env: { MQX_DRY_RUN: 'true' } });
    expect(JSON.parse(json.out)).toEqual({ dryRun: true, queue: 'Q', messages: [{ index: 2, msgId: id(2), correlId: id(0) }], leftOut: 0 });
    expect(qm.calls).toEqual([]);
  });

  it('takes IDs, all of which must be there', async () => {
    const qm = orders();
    expect(await run(qm, ['messages', 'delete', 'Q', id(1), id(9), '--yes'])).toMatchObject({ code: 4 });
    expect(qm.calls).toEqual([]);
    expect(await run(qm, ['messages', 'move', 'Q', 'D', id(4), id(1), '--yes'], { env: { MQX_TEXT: 'invoice' } })).toMatchObject({ code: 0 });
    expect([left(qm), left(qm, 'D')]).toEqual([['invoice', '-'], ['order 1', 'order 2']]);
  });

  it('asks nothing when there is nothing to do', async () => {
    expect(await run(new FakeManager({ Q: [] }), ['messages', 'delete', 'Q', '--all'], { answer: false })).toMatchObject({ code: 0, asked: [], out: '0 message(s) deleted\n' });
  });

  it('takes the messages it found, also when others have the same IDs (CLI-045)', async () => {
    const same = () => new FakeManager({ Q: ['keep 1', 'order', 'keep 2'].map((text, i) => ({ id: id(1), token: `t${i}`, text })) });
    for (const [command, stays] of [
      [['delete', 'Q', '--yes'], ['keep 1', 'keep 2']],
      [['move', 'Q', 'D', '--yes'], ['keep 1', 'keep 2']],
      [['copy', 'Q', 'D'], ['keep 1', 'order', 'keep 2']],
    ] as const) {
      const qm = same();
      expect(await run(qm, ['messages', ...command, '--text', 'order'])).toMatchObject({ code: 0 });
      expect([left(qm), left(qm, 'D')]).toEqual([stays, command[0] === 'delete' ? [] : ['order']]);
    }
  });

  it('counts the messages deleted before an error in the middle of a group', async () => {
    const qm = new FakeManager({ Q: Array.from({ length: 250 }, (_, i) => ({ id: i.toString(16).padStart(48, '0'), text: 'x' })) });
    qm.deletes = 160;
    const { code, err } = await run(qm, ['messages', 'delete', 'Q', '--all', '--yes', '--json']);
    expect([code, left(qm).length]).toEqual([1, 90]);
    expect(JSON.parse(err)).toMatchObject({ error: { reasonCode: 2016, details: { Deleted: '160' } } });
  });

  it('works in groups of 100, and tells how many were done when it is stopped', async () => {
    const qm = new FakeManager({ Q: Array.from({ length: 250 }, (_, i) => ({ id: i.toString(16).padStart(48, '0'), text: 'x' })) });
    // Three pauses to find them, then one before each group.
    const stopped = await run(qm, ['messages', 'delete', 'Q', '--all', '--yes', '--json'], { stopAfter: 5 });
    expect(qm.calls).toEqual(['delete 100', 'delete 100']);
    expect(stopped.code).toBe(130);
    expect(JSON.parse(stopped.err)).toEqual({ error: { message: 'Stopped', details: { Deleted: '200' } } });
  });
});

describe('a connection lost while browsing (CLI-034)', () => {
  const many = () => {
    const qm = new FakeManager({ Q: Array.from({ length: 250 }, (_, i) => ({ id: i.toString(16).padStart(48, '0'), text: i < 100 ? 'first' : 'later' })) });
    qm.breaksAt = 100;
    return qm;
  };

  it('ends with an error instead of giving messages twice', async () => {
    const { code, out, err } = await run(many(), ['messages', 'list', 'Q', '--json']);
    expect(code).toBe(5);
    expect(err).toContain('The result is not complete');
    expect(out.match(/"msgId"/gu)).toHaveLength(100);
  });

  it('leaves no export file', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'mqx-export-'));
    try {
      expect(await run(many(), ['messages', 'export', 'Q', join(folder, 'q.csv')])).toMatchObject({ code: 5, out: '' });
      expect(readdirSync(folder)).toEqual([]);
    } finally {
      rmSync(folder, { recursive: true });
    }
  });

  it('goes on when no message was given yet', async () => {
    const { code, out } = await run(many(), ['messages', 'list', 'Q', '--text', 'later', '--json']);
    expect([code, (JSON.parse(out) as unknown[]).length]).toEqual([0, 150]);
  });
});

describe('changes to objects (CLI-047, CLI-048)', () => {
  const rows = { A: { type: 'local', depth: 3 }, B: { type: 'local' }, R: { type: 'remote' }, S: { type: 'alias', baseQueue: 'SYSTEM.X' } } as const;

  it('checks all before the first change', async () => {
    for (const [wrong, code] of [['NONE', 4], ['R', 1]] as const) {
      const qm = new FakeManager({}, rows);
      expect(await run(qm, ['queues', 'set', 'A', wrong, '--get', 'inhibited'])).toMatchObject({ code, out: '' });
      expect(qm.calls).toEqual([]);
    }
  });

  it('goes on after an error, but not without a connection', async () => {
    const denied = new FakeManager({}, rows, { A: 2035 });
    const { code, out } = await run(denied, ['queues', 'set', 'A', 'B', '--get', 'inhibited', '--put', 'allowed', '--json']);
    expect(code).toBe(3);
    expect(JSON.parse(out)).toMatchObject([{ name: 'A', result: 'failed', error: { reasonCode: 2035 } }, { name: 'B', result: 'get inhibited, put allowed' }]);
    const lost = await run(new FakeManager({}, rows, { A: 2009 }), ['queues', 'set', 'A', 'B', '--put', 'allowed', '--json']);
    expect(lost.code).toBe(5);
    expect(JSON.parse(lost.out)).toMatchObject([{ result: 'failed' }, { name: 'B', result: 'not tried' }]);
  });

  it('empties queues, those of IBM MQ only with --system', async () => {
    const qm = new FakeManager({ A: [{ id: id(1) }, { id: id(2) }, { id: id(3) }] }, rows);
    expect(JSON.parse((await run(qm, ['queues', 'empty', 'A', '--yes', '--json'])).out)).toEqual([{ name: 'A', result: 'emptied', deleted: 3 }]);
    expect(await run(qm, ['queues', 'empty', 'S', '--yes'])).toMatchObject({ code: 1, err: expect.stringContaining('--system') as string });
    // The messages deleted before an error are gone too (CLI-046).
    const refused = new FakeManager({ F: [{ id: id(1) }, { id: id(2) }, { id: id(3) }] });
    Object.assign(refused, { rows: { F: { type: 'local', depth: 3 } }, failing: { F: 2016 } });
    expect(JSON.parse((await run(refused, ['queues', 'empty', 'F', '--yes', '--json'])).err)).toMatchObject({ error: { reasonCode: 2016, details: { Deleted: '2' } } });
    expect(await run(qm, ['queues', 'empty', 'S', '--yes', '--system'])).toMatchObject({ code: 0 });
    const asked = await run(qm, ['queues', 'empty', 'A', '--truncate'], { answer: true });
    expect(asked.asked[0]).toBe('A: 3 message(s)\nGoing to empty (truncate) queue(s) A on QM1. Go on?');
    expect(qm.calls.at(-1)).toBe('A {"type":"truncate"}');
  });

  it('warns before it stops its own channel', async () => {
    const qm = new FakeManager({}, { OWN: { type: 'server-connection' }, S1: { type: 'sender' } } as const);
    expect((await run(qm, ['channels', 'stop', 'OWN'], { answer: false })).asked[0]).toContain('mqx is connected through OWN');
    expect(await run(qm, ['channels', 'reset', 'OWN', '--yes'])).toMatchObject({ code: 1, err: expect.stringContaining('does not apply') as string });
    await run(qm, ['channels', 'stop', 'S1', '--mode', 'force', '--inactive', '--yes']);
    await run(qm, ['channels', 'resolve', 'S1', '--action', 'backout', '--yes']);
    await run(qm, ['channels', 'reset', 'S1', '--sequence', '7', '--yes']);
    await run(qm, ['channels', 'start', 'S1']);
    expect(qm.calls).toEqual(['S1 {"type":"stop","mode":"force","inactive":true}', 'S1 {"type":"resolve","action":"backout"}', 'S1 {"type":"reset","sequenceNumber":7}', 'S1 {"type":"start"}']);
  });
});

describe('messages put (CLI-049)', () => {
  const options = (args: string[], env: Environment = {}) => readPutOptions(readOptions(args, messageChangeCommands['messages put'].options, env).values);

  it('reads the options', () => {
    expect(options([])).toMatchObject({ priority: 5, ccsid: 1208 });
    expect(options(['--persistence', 'yes', '--expiry', '2.5', '--type', 'request', '--reply-to-queue', 'R', '--correl-id', 'AB'])).toMatchObject({ persistence: 'persistent', expiry: 25, type: 'request', replyToQueue: 'R', correlId: 'ab'.padEnd(48, '0') });
    expect(options(['--correl-id', 'new']).correlId).toMatch(/^[\da-f]{48}$/u);
    expect(options([], { MQX_PROPERTY: 'a=1\nb:boolean=true\n' }).properties).toEqual([{ name: 'a', type: 'string', value: '1' }, { name: 'b', type: 'boolean', value: '1' }]);
  });

  it('reads properties with their type', () => {
    expect(['a=x=y:z', 'a=', 'a:integer=5', 'a:integer=5000000000', 'a:decimal=1.5', 'a:boolean=false'].map(readProperty).map(({ type, value }) => [type, value])).toEqual([
      ['string', 'x=y:z'], ['string', ''], ['i4', '5'], ['i8', '5000000000'], ['r8', '1.5'], ['boolean', '0'],
    ]);
    for (const wrong of ['a', '=1', 'a:date=1', 'a:integer=x', 'a:boolean=maybe', '1a=x']) expect(() => readProperty(wrong), wrong).toThrow();
  });
});
