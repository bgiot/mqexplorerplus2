/** The built program against a queue manager: what a script sees. */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MessageSummary } from '@mqx/mq-core';
import { IbmQueueManagerConnection } from '@mqx/mq-ibm';

const host = process.env['MQX_IT_HOST'];
const password = process.env['MQX_IT_ADMIN_PASSWORD'] ?? '';
const tlsDir = process.env['MQX_IT_TLS_DIR'];
const name = process.env['MQX_IT_QM'] ?? 'QM1';
const QUEUE = 'DEV.QUEUE.3';
const root = join(import.meta.dirname, '..');

const ADDRESS = ['--qm', name, '--host', host ?? '', '--channel', 'DEV.ADMIN.SVRCONN'];
const CONNECTION = [...ADDRESS, '--user', 'admin', '--password', password];

interface Outcome {
  code: number | null;
  out: string;
  err: string;
}

/** `during` can act while the program runs. */
function mqx(args: string[], { env = {}, input = '', during }: { env?: Record<string, string>; input?: string; during?: (kill: (signal: NodeJS.Signals) => void) => void } = {}): Promise<Outcome> {
  const child = spawn(process.execPath, [join(root, 'out/mqx.js'), ...args], { env: { ...process.env, ...env } });
  const outcome: Outcome = { code: null, out: '', err: '' };
  child.stdout.setEncoding('utf8').on('data', (t: string) => (outcome.out += t));
  child.stderr.setEncoding('utf8').on('data', (t: string) => (outcome.err += t));
  child.stdin.on('error', () => undefined); // it may end without reading
  child.stdin.end(input);
  during?.((signal) => child.kill(signal));
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve({ ...outcome, code }));
  });
}

async function json<T>(...args: string[]): Promise<T> {
  const { code, out, err } = await mqx([...args, ...CONNECTION, '--json']);
  expect({ code, err }).toEqual({ code: 0, err: '' });
  return JSON.parse(out) as T;
}

describe.runIf(host)('mqx (spec 13)', () => {
  let qm: IbmQueueManagerConnection;
  let dir: string;
  const empty = async () => {
    while (!(await qm.emptyQueue(QUEUE)).empty);
  };

  beforeAll(async () => {
    await build({ root, configFile: join(root, 'vite.config.ts'), logLevel: 'error' });
    qm = await IbmQueueManagerConnection.connect({ kind: 'remote', queueManager: name, host: host ?? '', port: 1414, channel: 'DEV.ADMIN.SVRCONN', userId: 'admin', password });
    await empty();
    const put = { queue: QUEUE, ccsid: 1208, priority: 4 };
    await qm.putMessages({ ...put, texts: ['<order id="1">é</order>'], properties: [{ name: 'kind', type: 'string', value: 'new' }] });
    await qm.putMessages({ ...put, texts: ['HELLO WORLD', 'second'], correlId: 'ab'.repeat(24) });
    await qm.putMessages({ ...put, texts: [], data: new Uint8Array([0, 0xc1, 0xc2, 0xff]) });
    dir = mkdtempSync(join(tmpdir(), 'mqx-cli-'));
  });
  afterAll(async () => {
    await empty();
    await qm.disconnect();
    rmSync(dir, { recursive: true, force: true });
  });

  it('takes the password from an option, a file, the standard input or the environment', async () => {
    const file = join(dir, 'password.txt');
    writeFileSync(file, `${password}\n`);
    const user = [...ADDRESS, '--user', 'admin'];
    const outcomes = await Promise.all([
      mqx(['qm', 'show', ...CONNECTION]),
      mqx(['qm', 'show', ...user, '--password-file', file]),
      mqx(['qm', 'show', ...user, '--password-file', '-'], { input: password }),
      mqx(['qm', 'show'], { env: { MQX_QM: name, MQX_HOST: host ?? '', MQX_CHANNEL: 'DEV.ADMIN.SVRCONN', MQX_USER: 'admin', MQX_PASSWORD: password } }),
    ]);
    for (const { code, out, err } of outcomes) {
      expect({ code, err }).toEqual({ code: 0, err: '' });
      expect(out).toMatch(new RegExp(`^Name: +${name}\n`, 'u'));
    }
  });

  it('tells by its exit code what went wrong, and never shows a password', async () => {
    const silent = createServer().listen(0, '127.0.0.1');
    await new Promise((r) => silent.once('listening', r));
    const port = String((silent.address() as AddressInfo).port);
    const nobody = ['--qm', name, '--host', '127.0.0.1', '--channel', 'C'];
    const [noPassword, wrongPassword, refused, late, unknownQueue, wrongOption] = await Promise.all([
      mqx(['qm', 'show', ...ADDRESS, '--user', 'admin']),
      mqx(['qm', 'show', ...ADDRESS, '--user', 'admin', '--password', 'wrong-one', '--json']),
      mqx(['qm', 'show', ...nobody, '--port', '1']),
      mqx(['qm', 'show', ...nobody, '--port', port, '--connect-timeout', '2']),
      mqx(['messages', 'list', 'NO.SUCH.QUEUE', ...CONNECTION]),
      mqx(['queues', 'list', ...CONNECTION, '--nonsense']),
    ]);
    silent.close();
    expect(noPassword).toMatchObject({ code: 2, out: '', err: expect.stringContaining('No password for admin') as string });
    expect(wrongPassword).toMatchObject({ code: 3, out: '' });
    expect(JSON.parse(wrongPassword.err)).toMatchObject({ error: { reasonCode: 2035, reasonName: 'MQRC_NOT_AUTHORIZED' } });
    expect(refused).toMatchObject({ code: 5, out: '', err: expect.stringContaining('Connection failed') as string });
    expect(late).toMatchObject({ code: 5, out: '', err: expect.stringContaining('within 2 seconds') as string });
    expect(unknownQueue).toMatchObject({ code: 4, out: '' });
    expect(wrongOption).toMatchObject({ code: 2, out: '' });
    expect(JSON.stringify([noPassword, wrongPassword, unknownQueue, wrongOption])).not.toMatch(new RegExp(`wrong-one|${password}`, 'u'));
  });

  it('lists and shows queues, channels and listeners', async () => {
    const [queues, busy, channels, listeners, shown] = await Promise.all([
      json<{ name: string; depth?: number }[]>('queues', 'list', '--prefix', 'DEV.', '--type', 'local'),
      json<{ name: string }[]>('queues', 'list', '--contains', 'queue.3', '--over', '3'),
      json<{ name: string; type: string }[]>('channels', 'list', '--type', 'server-connection'),
      json<{ port?: number }[]>('listeners', 'list', '--system', '--status', 'running'),
      mqx(['queues', 'show', QUEUE, 'NO.SUCH.QUEUE', ...CONNECTION]),
    ]);
    expect(queues.find((q) => q.name === QUEUE)?.depth).toBe(4);
    expect(busy.map((q) => q.name)).toEqual([QUEUE]);
    expect(channels.map((c) => c.name)).toContain('DEV.ADMIN.SVRCONN');
    expect(channels.some((c) => c.name.startsWith('SYSTEM.') || c.type !== 'server-connection')).toBe(false);
    expect(listeners).toContainEqual(expect.objectContaining({ port: 1414 }));
    expect(shown.code).toBe(4);
    expect(shown.out).toContain(QUEUE);
    expect(shown.err).toBe('Queue NO.SUCH.QUEUE does not exist\n');
  });

  it('lists, searches and shows messages, and leaves them on the queue', async () => {
    type Row = Omit<MessageSummary, 'putTime'> & { putTime: string };
    const all = await json<Row[]>('messages', 'list', QUEUE);
    const [order, hello, , binary] = all;
    if (!order || !hello || !binary) throw new Error('Messages are missing');
    expect(all).toHaveLength(4);
    expect(Math.abs(Date.parse(order.putTime) - Date.now())).toBeLessThan(600_000);

    const definition = join(dir, 'words.mpd');
    writeFileSync(definition, '<parser><message><field label="First" length="5"/><const label="Space" value=" "/><field label="Second" length="5"/></message></parser>');
    const file = join(dir, 'body.bin');
    const [byText, byBytes, two, none, text, bytes, full, saved, properties, parsed, wrongCorrelation] = await Promise.all([
      json<Row[]>('messages', 'list', QUEUE, '--text', 'hello', '--priority', '4', '--from', '2020-01-01'),
      json<Row[]>('messages', 'list', QUEUE, '--hex', 'C1 C2'),
      json<Row[]>('messages', 'list', QUEUE, '--limit', '2'),
      json<Row[]>('messages', 'list', QUEUE, '--before', '2020-01-01'),
      mqx(['messages', 'show', QUEUE, order.msgId, ...CONNECTION]),
      mqx(['messages', 'show', QUEUE, binary.msgId.toUpperCase(), ...CONNECTION]),
      json<{ text: string; hex: string }>('messages', 'show', QUEUE, hello.msgId, '--correl-id', 'ab'.repeat(24)),
      json<{ length: number }>('messages', 'show', QUEUE, binary.msgId, '--output', file),
      json<{ descriptor: { name: string }[]; properties: object[] }>('messages', 'properties', QUEUE, order.msgId),
      mqx(['messages', 'parse', QUEUE, hello.msgId, '--definition', definition, ...CONNECTION]),
      mqx(['messages', 'show', QUEUE, hello.msgId, '--correl-id', 'cd', ...CONNECTION]),
    ]);
    expect(byText.map((m) => m.index)).toEqual([2, 4]); // a message without text always passes, as in the app
    expect(byBytes.map((m) => m.index)).toEqual([4]);
    expect(two.map((m) => m.index)).toEqual([1, 2]);
    expect(none).toEqual([]);
    expect(text).toEqual({ code: 0, out: '<order id="1">é</order>', err: '' });
    expect(bytes.out).toContain('00 c1 c2 ff');
    expect(full).toMatchObject({ text: 'HELLO WORLD', hex: Buffer.from('HELLO WORLD').toString('hex') });
    expect(saved.length).toBe(4);
    expect([...readFileSync(file)]).toEqual([0, 0xc1, 0xc2, 0xff]);
    expect(properties.properties).toContainEqual(expect.objectContaining({ name: 'kind', value: 'new' }));
    expect(parsed).toEqual({ code: 0, out: 'First: HELLO\nSpace:  \nSecond: WORLD\n', err: '' });
    expect(wrongCorrelation.code).toBe(4);
    expect((await qm.describeQueues([QUEUE]))[0]?.depth).toBe(4);
  });

  it('exports to CSV, and replaces a file only when told to', async () => {
    const file = join(dir, 'all.csv');
    const args = ['messages', 'export', QUEUE, file, '--with-hex'];
    expect(await json(...args)).toEqual({ file, written: 4, missed: 0 });
    const csv = readFileSync(file, 'utf8');
    expect(csv.split('\r\n')).toHaveLength(6);
    expect(csv).toContain('"00C1C2FF"');
    expect(await mqx([...args, ...CONNECTION])).toMatchObject({ code: 2, err: expect.stringContaining('exists already') as string });
    expect(await json(...args, '--text', 'second', '--hex', '73', '--force')).toMatchObject({ written: 1 });
    expect(await mqx(['messages', 'export', 'NO.SUCH.QUEUE', join(dir, 'none.csv'), ...CONNECTION])).toMatchObject({ code: 4 });
    expect(existsSync(join(dir, 'none.csv'))).toBe(false);
  });

  it.runIf(tlsDir)('connects with TLS', async () => {
    const tls = ['--tls-cipher', 'ANY_TLS12_OR_HIGHER', '--tls-key-repository', join(tlsDir ?? '', 'client.p12'), '--tls-key-password', 'mqx-test'];
    const { code, err } = await mqx(['qm', 'show', '--qm', name, '--host', host ?? '', '--channel', 'MQX.TLS', '--user', 'admin', '--password', password, ...tls]);
    expect({ code, err }).toEqual({ code: 0, err: '' });
  });

  it.skipIf(process.platform === 'win32')('leaves nothing behind when it is stopped during an export', async () => {
    const texts = Array.from({ length: 4000 }, (_, i) => `${i} ${'x'.repeat(20_000)}`);
    for (let at = 0; at < texts.length; at += 500) await qm.putMessages({ queue: QUEUE, ccsid: 1208, priority: 4, texts: texts.slice(at, at + 500) });
    const parts = () => readdirSync(dir).filter((f) => f.endsWith('.part'));
    let seen = false;
    const { code } = await mqx(['messages', 'export', QUEUE, join(dir, 'big.csv'), ...CONNECTION], {
      during: (kill) => {
        const timer = setInterval(() => {
          if (parts().length === 0) return;
          seen = true;
          clearInterval(timer);
          kill('SIGINT');
        }, 5);
      },
    });
    expect({ seen, code, parts: parts(), saved: existsSync(join(dir, 'big.csv')) }).toEqual({ seen: true, code: 130, parts: [], saved: false });
  });
});
