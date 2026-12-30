import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DumpProgress, LoadSession, MqError, RawMessage, UnloadOptions, UnloadSession } from '@mqx/mq-core';
import { createLoad, createUnload, type DumpJob } from './dump-jobs.ts';

let folder: string;
let path: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'mqx-dump-'));
  path = join(folder, 'q.qdump');
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const mqError = (reasonCode: number): MqError => ({ message: 'MQ failed', reasonCode, details: {} });
const toError = (e: unknown): MqError => (typeof e === 'object' && e !== null && 'details' in e ? (e as MqError) : { message: String(e), details: {} });
const bodyOf = (text: string) => new Uint8Array(Buffer.from(text));

/** A queue with units of work. `before` runs ahead of each call and may throw. */
class FakeQueue implements UnloadSession, LoadSession {
  uncommitted: string[] = [];
  removed: string[] = [];
  closed = 0;
  private cursor = -1;
  constructor(
    public messages: string[],
    private readonly transaction: boolean,
    private readonly before: (call: string, n: number) => void = () => undefined,
    private readonly after: (call: string, n: number) => void = () => undefined,
  ) {}
  private readonly calls = new Map<string, number>();
  private call<T>(name: string, op: () => T): T {
    const n = (this.calls.get(name) ?? 0) + 1;
    this.calls.set(name, n);
    this.before(name, n);
    const result = op();
    this.after(name, n);
    return result;
  }
  read = () =>
    this.call('read', () => {
      const text = this.messages[++this.cursor];
      return text === undefined ? undefined : { md: {}, body: bodyOf(text), converted: !text.startsWith('odd') };
    });
  remove = () =>
    this.call('remove', () => {
      const text = this.messages[this.cursor] ?? '';
      if (text.startsWith('taken')) return false;
      (this.transaction ? this.uncommitted : this.removed).push(text);
      return true;
    });
  put = (message: RawMessage) =>
    this.call('put', () => {
      (this.transaction ? this.uncommitted : this.messages).push(Buffer.from(message.body).toString());
    });
  commit = () =>
    this.call('commit', () => {
      this.removed.push(...this.uncommitted);
      this.uncommitted = [];
    });
  close = () => void this.closed++;
}

const defaults: UnloadOptions = { remove: false, header: true, messageIndex: false, descriptor: true, asciiColumn: false, asciiFile: true };
function run(job: DumpJob): DumpProgress {
  for (;;) {
    const p = job.step();
    if (p.end) return p;
  }
}
const unload = (session: UnloadSession, options: Partial<UnloadOptions> = {}) =>
  createUnload({ session, path, id: '0123456789', queueManager: 'QM1', queue: 'Q', options: { ...defaults, ...options }, toError });
/** Bodies in the file, all of them text. */
const inFile = () => [...readFileSync(path, 'latin1').matchAll(/^S "(.*)"$/gmu)].map((m) => m[1]);
const check = () => run(createLoad({ path, toError }));

describe('unload', () => {
  it('leaves the messages and puts a complete file in place', () => {
    writeFileSync(path, 'older file');
    const queue = new FakeQueue(['a', 'odd b', 'c'], false);
    const job = unload(queue, { messageIndex: true });
    expect(run(job)).toEqual({ messages: 3, unconverted: 1, end: true });
    expect(job.stop()).toEqual({ messages: 3, unconverted: 1, end: true });
    expect(inFile()).toEqual(['a', 'odd b', 'c']);
    expect(readFileSync(path, 'latin1')).toMatch(/^\* QLOAD .*\n\* Qmgr {2}= QM1\n\* Queue = Q\n\n\* Index 1\nA VER 2\n/u);
    expect(queue.removed).toEqual([]);
    expect(queue.closed).toBe(1);
    expect(readdirSync(folder)).toEqual(['q.qdump']);
    expect(check()).toEqual({ messages: 3, unconverted: 0, end: true });
  });

  it('keeps an existing file when it fails or is stopped', () => {
    writeFileSync(path, 'older file');
    const failing = new FakeQueue(['a', 'b'], false, (call, n) => {
      if (call === 'read' && n === 2) throw mqError(2016);
    });
    expect(run(unload(failing))).toEqual({ messages: 0, unconverted: 0, end: true, error: mqError(2016) });
    const never = unload(new FakeQueue(['a'], false));
    expect(never.stop()).toMatchObject({ messages: 0, end: true });
    expect(never.step()).toMatchObject({ messages: 0, end: true });
    expect(readFileSync(path, 'latin1')).toBe('older file');
    expect(readdirSync(folder)).toEqual(['q.qdump']);
  });

  it.each([
    ['the first read fails', 'read', undefined],
    ['the first read fails, with transactions', 'read', 2],
    ['the first removal is refused', 'remove', undefined],
    ['the first removal is refused, with transactions', 'remove', 2],
    ['the first commit is backed out', 'commit', 2],
  ])('keeps an existing file when messages are to be removed and %s', (_, call, transactionSize) => {
    writeFileSync(path, 'older file');
    const queue = new FakeQueue(['a', 'b', 'c'], transactionSize !== undefined, (name) => {
      if (name === call) throw mqError(2016);
    });
    expect(run(unload(queue, { remove: true, transactionSize }))).toEqual({ messages: 0, unconverted: 0, end: true, error: mqError(2016) });
    expect(queue.removed).toEqual([]);
    expect(readFileSync(path, 'latin1')).toBe('older file');
    expect(readdirSync(folder)).toEqual(['q.qdump']);
  });

  it('keeps an existing file when it is stopped before anything was removed', () => {
    writeFileSync(path, 'older file');
    expect(unload(new FakeQueue(['a'], true), { remove: true, transactionSize: 2 }).stop()).toMatchObject({ messages: 0, end: true });
    expect(readFileSync(path, 'latin1')).toBe('older file');
  });

  it.each([undefined, 2])('replaces an existing file once messages are removed, by %s', (transactionSize) => {
    writeFileSync(path, 'older file');
    const onRemoval: string[][] = [];
    const queue: FakeQueue = new FakeQueue(['a', 'b', 'c'], transactionSize !== undefined, (call) => {
      // From here on the file is the only copy, so it must have its name.
      if (call === (transactionSize ? 'commit' : 'remove')) onRemoval.push(inFile() as string[]);
    });
    expect(run(unload(queue, { remove: true, transactionSize }))).toEqual({ messages: 3, unconverted: 0, end: true });
    expect(onRemoval).toEqual(transactionSize ? [['a', 'b'], ['a', 'b', 'c']] : [['a'], ['a', 'b'], ['a', 'b', 'c']]);
    expect(inFile()).toEqual(['a', 'b', 'c']);
    expect(readdirSync(folder)).toEqual(['q.qdump']);
  });

  it.each([
    ['stay on the queue', {}],
    ['are to be removed', { remove: true }],
    ['are to be removed in transactions', { remove: true, transactionSize: 10 }],
  ])('leaves no file and removes nothing when it cannot be saved, for messages that %s', (_, options) => {
    const queue = new FakeQueue(['a', 'b'], 'transactionSize' in options, (call, n) => {
      if (call === 'read' && n === 1) mkdirSync(path); // nothing can be put in its place
    });
    expect(run(unload(queue, options))).toMatchObject({ messages: 0, end: true, error: { message: expect.stringContaining('could not be saved') as string } });
    expect(queue.removed).toEqual([]);
    expect(readdirSync(folder)).toEqual(['q.qdump']); // the folder
  });

  it('does not touch the queue when a folder has the name of the file', () => {
    mkdirSync(path);
    const queue = new FakeQueue(['a'], false);
    expect(run(unload(queue, { remove: true }))).toMatchObject({ messages: 0, error: { message: 'The dump file could not be created' } });
    expect(queue.removed).toEqual([]);
    expect(readdirSync(folder)).toEqual(['q.qdump']);
  });

  it('writes a file without messages for an empty queue', () => {
    expect(run(unload(new FakeQueue([], true), { remove: true, transactionSize: 10 }))).toMatchObject({ messages: 0, end: true });
    expect(check()).toEqual({ messages: 0, unconverted: 0, end: true });
  });

  it('removes in transactions, each one after its messages are in the file', () => {
    const seen: number[] = [];
    const queue: FakeQueue = new FakeQueue(['a', 'b', 'c', 'taken', 'd', 'e'], true, (call) => {
      if (call === 'commit') seen.push(inFile().length);
    });
    expect(run(unload(queue, { remove: true, transactionSize: 2 }))).toMatchObject({ messages: 5, end: true });
    expect(seen).toEqual([2, 4, 5]);
    expect(queue.removed).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(inFile()).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it.each([
    ['a failing read', 'read', 4, 2016],
    ['a failing removal', 'remove', 4, 2016],
    ['a connection lost between two commits', 'read', 4, 2009],
    ['a commit that was backed out', 'commit', 2, 2003],
  ])('takes back from the file what went back to the queue: %s', (_, call, n, reason) => {
    const queue = new FakeQueue(['a', 'b', 'c', 'd', 'e'], true, (name, count) => {
      if (name === call && count === n) throw mqError(reason);
    });
    expect(run(unload(queue, { remove: true, transactionSize: 2 }))).toEqual({ messages: 2, unconverted: 0, end: true, error: mqError(reason) });
    expect(queue.removed).toEqual(['a', 'b']);
    expect(inFile()).toEqual(['a', 'b']);
    expect(check()).toMatchObject({ messages: 2, end: true });
  });

  it.each([2009, 2548, 2549])('keeps every message in the file when nobody knows whether the commit was done: %i', (reason) => {
    const queue = new FakeQueue(['a', 'b', 'c'], true, undefined, (call, n) => {
      if (call === 'commit' && n === 2) throw mqError(reason);
    });
    expect(run(unload(queue, { remove: true, transactionSize: 2 }))).toEqual({
      messages: 3,
      unconverted: 0,
      end: true,
      error: mqError(reason),
      warning: 'The last 1 message(s) in the file may still be on the queue.',
    });
    expect(inFile()).toEqual(['a', 'b', 'c']);
  });

  it('without transactions, keeps the file with what was removed so far', () => {
    const lost = new FakeQueue(['a', 'b', 'c'], false, undefined, (call, n) => {
      if (call === 'remove' && n === 2) throw mqError(2009);
    });
    expect(run(unload(lost, { remove: true }))).toMatchObject({ messages: 2, error: mqError(2009), warning: expect.stringContaining('last 1 message(s)') });
    expect(inFile()).toEqual(['a', 'b']);

    const refused = new FakeQueue(['a', 'b'], false, (call) => {
      if (call === 'remove') throw mqError(2016);
    });
    expect(run(unload(refused, { remove: true }))).toEqual({ messages: 0, unconverted: 0, end: true, error: mqError(2016) });
    expect(inFile()).toEqual(['a', 'b']); // the file from before
  });

  it('says why the file cannot be created, and does not touch the queue', () => {
    path = join(folder, 'missing', 'q.qdump');
    const queue = new FakeQueue(['a'], false);
    expect(run(unload(queue, { remove: true }))).toMatchObject({ end: true, error: { message: 'The dump file could not be created (ENOENT)' } });
    expect(queue.removed).toEqual([]);
    expect(queue.closed).toBe(1);
  });
});

describe('load and check', () => {
  const write = (texts: string[], extra = '') => writeFileSync(path, texts.map((t) => `N\nS "${t}"\n\n`).join('') + extra);
  const load = (queue: FakeQueue, transactionSize?: number) => createLoad({ path, session: queue, options: { context: 'all', ...(transactionSize ? { transactionSize } : {}) }, toError });

  it('checks a file and names the line of an error', () => {
    write(['a', 'b']);
    expect(check()).toEqual({ messages: 2, unconverted: 0, end: true });
    write(['a', 'b'], 'N\nX 4\n');
    expect(check()).toMatchObject({ end: true, error: { message: 'Badly formed HEX string on line 8' } });
    path = join(folder, 'none');
    expect(check()).toMatchObject({ end: true, error: { message: 'The dump file could not be opened (ENOENT)' } });
  });

  it('commits every N messages and at the end', () => {
    write(['a', 'b', 'c', 'd', 'e']);
    const commits: number[] = [];
    const queue: FakeQueue = new FakeQueue([], true, (call) => {
      if (call === 'commit') commits.push(queue.uncommitted.length);
    });
    expect(run(load(queue, 2))).toEqual({ messages: 5, unconverted: 0, end: true });
    expect(commits).toEqual([2, 2, 1]);
    expect(queue.closed).toBe(1);
  });

  it('counts only what stays on the queue after a failure', () => {
    write(['a', 'b', 'c', 'd']);
    const fail = (name: string, at: number, reason: number) => (call: string, n: number) => {
      if (call === name && n === at) throw mqError(reason);
    };
    expect(run(load(new FakeQueue([], true, fail('put', 4, 2053)), 2))).toMatchObject({ messages: 2, error: mqError(2053), warning: 'The problem is with message 4 of the file.' });
    expect(run(load(new FakeQueue([], false, fail('put', 4, 2053))))).toMatchObject({ messages: 3, warning: 'The problem is with message 4 of the file.' });
    expect(run(load(new FakeQueue([], true, fail('commit', 2, 2009)), 2))).toMatchObject({ messages: 2, warning: '2 more message(s) may be on the queue as well.' });
    expect(run(load(new FakeQueue([], false, fail('put', 2, 2009))))).toMatchObject({ messages: 1, warning: '1 more message(s) may be on the queue as well.' });
    expect(run(load(new FakeQueue([], true, fail('put', 2, 2009)), 9))).not.toHaveProperty('warning');
    expect(run(load(new FakeQueue([], true, fail('commit', 1, 2003)), 9))).toMatchObject({ messages: 0, error: mqError(2003) });
  });

  it('converts text IDs to EBCDIC for z/OS and back, and leaves the body alone (DMP-050)', () => {
    const id = (text: string) => new Uint8Array(Buffer.from(text.padEnd(24, '\0'), 'latin1'));
    const message: RawMessage = { md: { msgId: id('ORDER-1'), correlId: id('Reply 2'), groupId: id('') }, body: bodyOf('ORDER-1') };
    const session = (list: RawMessage[]): UnloadSession & LoadSession => {
      let next = 0;
      const read = () => {
        const m = list[next++];
        return m && { ...m, converted: true };
      };
      return { read, remove: () => true, put: (m) => void list.push(m), commit: () => undefined, close: () => undefined };
    };
    // From Windows to z/OS: converted by the load.
    run(unload(session([message])));
    const onZos: RawMessage[] = [];
    run(createLoad({ path, session: session(onZos), options: { context: 'all', idCcsid: 500 }, toError }));
    const hex = (b: Uint8Array | undefined) => Buffer.from(b ?? []).toString('hex').replace(/(00)+$/u, '');
    expect(hex(onZos[0]?.md.msgId)).toBe('d6d9c4c5d960f1');
    expect(hex(onZos[0]?.md.correlId)).toBe('d9859793a840f2');
    expect(hex(onZos[0]?.md.groupId)).toBe('');
    expect(onZos[0]?.body).toEqual(message.body);
    // From z/OS to Windows: converted by the unload.
    run(unload(session(onZos), { idCcsid: 500 }));
    const back: RawMessage[] = [];
    run(createLoad({ path, session: session(back), options: { context: 'all' }, toError }));
    expect(back[0]).toMatchObject(message);
  });

  it('undoes the open transaction when it is stopped', () => {
    write(Array.from({ length: 40_000 }, (_, i) => `message ${i}`));
    const queue = new FakeQueue([], true, (call, n) => {
      if (call === 'put' && n === 10) while (performance.now() < slow) void 0;
    });
    const slow = performance.now() + 300;
    const job = load(queue, 4);
    expect(job.step()).toEqual({ messages: 10, unconverted: 0, end: false });
    expect(job.stop()).toEqual({ messages: 8, unconverted: 0, end: true });
    expect(queue.uncommitted).toHaveLength(2);
    expect(queue.closed).toBe(1);
  });
});
