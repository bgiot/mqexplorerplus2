import { describe, expect, it } from 'vitest';
import type { ConnectionParams } from '@mqx/mq-core';
import { commands, readCommandLine } from './command-line.ts';
import { withPasswords, type PasswordSources } from './connection.ts';
import { UsageError } from './errors.ts';
import type { Environment } from './options.ts';

const REMOTE = ['--qm', 'QM1', '--host', 'h', '--channel', 'C'];

function read(args: string[], env: Environment = {}) {
  const request = readCommandLine(args, '1.2.3', env, false);
  if (request.kind !== 'command') throw new Error('No command');
  return request;
}
function connected(args: string[], env?: Environment) {
  const { connection, ...request } = read(args, env);
  if (!connection) throw new Error('No connection');
  return { connection, ...request };
}
const params = (args: string[], env?: Environment) => connected(['qm', 'show', ...args], env).connection.params;
const problem = (args: string[], env?: Environment): string => {
  try {
    read(args, env);
  } catch (e) {
    if (e instanceof UsageError) return e.message;
    throw e;
  }
  return 'none';
};

describe('command line (CLI-002, CLI-003)', () => {
  it('explains every command, with all its options, without a connection', () => {
    const text = (args: string[]) => {
      const request = readCommandLine(args, '1.2.3', {}, false);
      return request.kind === 'text' ? request.text : '';
    };
    for (const args of [[], ['--help'], ['help']]) for (const name of Object.keys(commands)) expect(text(args)).toContain(name);
    expect(text(['queues', '--help'])).toContain('queues list');
    expect(text(['queues', '--help'])).not.toContain('channels list');
    for (const [name, { options }] of Object.entries(commands)) {
      const help = text([...name.split(' '), '--help']);
      for (const option of [...Object.keys(options), ...(name === 'dumps check' ? [] : ['qm', 'password-file']), 'json']) expect(help).toContain(`--${option}`);
    }
    expect(text(['--version'])).toBe('1.2.3\n');
  });

  it.each([
    [['quit'], 'There is no command "quit"'],
    [['queues', 'destroy'], 'There is no command "queues destroy"'],
    [['--qm', 'QM1', 'queues', 'list'], 'Start with the command'],
    [['queues', 'list', ...REMOTE, '--colour', 'red'], '--colour'],
    [['queues', 'list', ...REMOTE, 'EXTRA'], 'takes no names'],
    [['queues', 'list', ...REMOTE, '--type', 'big'], '--type must be one of: local'],
    [['queues', 'list', ...REMOTE, '--over', '101%'], '--over must be'],
    [['queues', 'show', ...REMOTE], 'name of the queue is missing'],
    [['queues', 'show', ...REMOTE, 'Q'.repeat(49)], '1 to 48 characters'],
    [['channels', 'show', ...REMOTE, 'C'.repeat(21)], '1 to 20 characters'],
    [['messages', 'list', ...REMOTE], 'The queue is missing'],
    [['messages', 'list', 'Q', ...REMOTE, '--text', '('], 'not a valid regular expression'],
    [['messages', 'list', 'Q', ...REMOTE, '--hex', 'abc'], 'whole bytes'],
    [['messages', 'list', 'Q', ...REMOTE, '--hex-in', 'msg-id'], 'needs --hex'],
    [['messages', 'list', 'Q', ...REMOTE, '--from', '2026-02-30'], '--from must be a date'],
    [['messages', 'list', 'Q', ...REMOTE, '--limit', '0'], '--limit must be'],
    [['messages', 'show', 'Q', ...REMOTE], 'The message ID is missing'],
    [['messages', 'show', 'Q', 'xyz', ...REMOTE], 'must be hexadecimal'],
    [['messages', 'parse', 'Q', 'ab', ...REMOTE], '--definition is missing'],
    [['messages', 'export', 'Q', import.meta.filename, ...REMOTE], 'exists already'],
    [['queues', 'set', 'Q', ...REMOTE], 'Give --get, --put or both'],
    [['queues', 'empty', 'Q', ...REMOTE], 'add --yes'],
    [['queues', 'empty', 'SYSTEM.ADMIN.EVENT', ...REMOTE, '--yes'], 'add --system'],
    [['channels', 'stop', 'C', ...REMOTE], 'add --yes'],
    [['channels', 'resolve', 'C', ...REMOTE, '--yes'], '--action is missing'],
    [['listeners', 'stop', 'L', ...REMOTE], 'add --yes'],
    [['messages', 'delete', 'Q', ...REMOTE, '--yes'], 'Say which messages'],
    [['messages', 'delete', 'Q', 'xyz', ...REMOTE, '--yes'], '"xyz" is not a message ID'],
    [['messages', 'delete', 'Q', 'ab', ...REMOTE, '--all', '--yes'], 'not both'],
    [['messages', 'delete', 'Q', 'ab', ...REMOTE, '--text', 'x', '--yes'], 'not both'],
    [['messages', 'delete', 'Q', ...REMOTE, '--all', '--text', 'x', '--yes'], 'not both'],
    [['messages', 'delete', 'Q', 'ab', 'cd', ...REMOTE, '--correl-id', '01', '--yes'], 'goes with one message ID'],
    [['messages', 'delete', 'Q', ...REMOTE, '--all'], 'add --yes'],
    [['messages', 'move', 'Q', ...REMOTE, '--all', '--yes'], 'The destination is missing'],
    [['messages', 'move', 'Q', 'Q', ...REMOTE, '--all', '--yes'], 'the same queue'],
    [['messages', 'move', 'Q', 'Q ', ...REMOTE, '--all', '--yes'], 'the same queue'],
    [['messages', 'put', 'Q', ...REMOTE], 'Give one of --message'],
    [['messages', 'put', 'Q', ...REMOTE, '--message', 'a', '--file', '-'], 'Give one of --message'],
    [['messages', 'put', 'Q', ...REMOTE, '--message', 'a', '--type', 'request'], 'needs --reply-to-queue'],
    [['messages', 'put', 'Q', ...REMOTE, '--message', 'a', '--expiry', '1.23'], '--expiry must be'],
    [['messages', 'put', 'Q', ...REMOTE, '--message', 'a', '--property', 'JMSType=x'], 'is not a property'],
    [['messages', 'put', 'Q', ...REMOTE, '--message', 'a', '--property', 'a=1', '--property', 'a=2'], 'there twice'],
    [['messages', 'put', 'Q', ...REMOTE, '--file', '-', '--user', 'u', '--password-file', '-'], 'cannot both come from the standard input'],
    [['dumps', 'create', 'Q', import.meta.filename, ...REMOTE], 'exists already'],
    [['dumps', 'create', 'Q', 'new.qdump', ...REMOTE, '--remove'], 'add --yes'],
    [['dumps', 'create', 'Q', 'new.qdump', ...REMOTE, '--transaction-size', '5'], 'goes with --remove'],
    [['dumps', 'create', 'Q', 'new.qdump', ...REMOTE, '--correl-id', 'ab', '--text', 'x'], '--text cannot be used with --correl-id'],
    [['dumps', 'create', 'Q', 'new.qdump', ...REMOTE, '--ebcdic-ids', '1208'], '--ebcdic-ids must be one of'],
    [['dumps', 'load', 'Q', 'nowhere.qdump', ...REMOTE], 'does not exist'],
    [['dumps', 'check', import.meta.filename, ...REMOTE], '--qm'],
  ])('%j: %s', (args, message) => expect(problem(args)).toContain(message));

  it('takes what allows more to be lost from the command line only (CLI-016)', () => {
    const env = { MQX_YES: 'true', MQX_ALL: 'true', MQX_SYSTEM: 'true', MQX_REMOVE: 'true' };
    expect(problem(['messages', 'delete', 'Q', ...REMOTE], env)).toContain('Say which messages');
    expect(problem(['messages', 'delete', 'Q', ...REMOTE, '--all'], env)).toContain('add --yes');
    expect(problem(['queues', 'empty', 'SYSTEM.ADMIN.EVENT', ...REMOTE, '--yes'], env)).toContain('add --system');
    expect(problem(['dumps', 'create', 'Q', 'new.qdump', ...REMOTE], env)).toBe('none');
    expect(problem(['messages', 'delete', 'Q', ...REMOTE, '--all', '--dry-run'])).toBe('none');
  });
});

describe('connection (CLI-010 to CLI-016)', () => {
  it('reads each kind', () => {
    expect(params(REMOTE)).toMatchObject({ kind: 'remote', queueManager: 'QM1', host: 'h', port: 1414, channel: 'C', userId: undefined, tls: undefined });
    expect(params(['--qm', 'QM1', '--local'])).toEqual({ kind: 'local', queueManager: 'QM1' });
    expect(params(['--qm', 'QM1', '--ccdt', 'file:///c.json'])).toMatchObject({ kind: 'remote', ccdtUrl: 'file:///c.json' });
    expect(params([...REMOTE, '--tls-cipher', 'ANY_TLS12', '--tls-key-repository', 'k.p12', '--exit', 'x(Y)'])).toMatchObject({
      tls: { cipherSpec: 'ANY_TLS12', keyRepository: 'k.p12', fips: false },
      securityExit: { name: 'x(Y)' },
    });
  });

  it.each([
    [[], '--qm is missing'],
    [['--qm', ''], '--qm is empty'],
    [['--qm', 'QM1'], 'Give --host and --channel'],
    [[...REMOTE, '--port', '70000'], '--port must be a whole number from 1 to 65535'],
    [[...REMOTE, '--local'], '--host cannot be used with --local'],
    [[...REMOTE, '--ccdt', 'x'], '--host cannot be used with --ccdt'],
    [[...REMOTE, '--password', 'x'], 'needs --user'],
    [[...REMOTE, '--user', 'u', '--password', 'x', '--password-file', 'y'], 'not both'],
    [[...REMOTE, '--tls-cipher', 'X'], 'needs --tls-key-repository'],
    [[...REMOTE, '--exit-data', 'X'], 'needs --exit'],
  ])('%j: %s', (args, message) => expect(problem(['qm', 'show', ...args])).toContain(message));

  it('takes every option from the environment, and the command line first', () => {
    const env = { MQX_QM: 'QM2', MQX_HOST: 'other', MQX_PORT: '1500', MQX_CHANNEL: 'E', MQX_USER: 'u', MQX_JSON: 'true', MQX_LIMIT: '', MQX_AVOID_PCF: 'no' };
    expect(params([], env)).toMatchObject({ queueManager: 'QM2', host: 'other', port: 1500, channel: 'E', userId: 'u' });
    expect(params(['--qm', 'QM1', '--port', '1414'], env)).toMatchObject({ queueManager: 'QM1', host: 'other', port: 1414 });
    expect(read(['messages', 'list', 'Q'], env)).toMatchObject({ json: true, connection: { avoidPcf: false } });
    expect(problem(['qm', 'show'], { ...env, MQX_PORT: 'x' })).toContain('MQX_PORT must be');
    expect(problem(['qm', 'show'], { ...env, MQX_JSON: 'maybe' })).toContain('MQX_JSON must be true or false');
    expect(problem(['messages', 'list', 'Q'], { ...env, MQX_PRIORITY: '12' })).toContain('MQX_PRIORITY must be');
  });

  it('lets a choice on the command line turn off what it excludes in the environment', () => {
    const env = { MQX_HOST: 'other', MQX_CHANNEL: 'E', MQX_USER: 'u', MQX_PASSWORD: 'p', MQX_TLS_CIPHER: 'X', MQX_TLS_KEY_REPOSITORY: 'k' };
    expect(params(['--qm', 'QM1', '--local'], env)).toEqual({ kind: 'local', queueManager: 'QM1' });
    expect(params(['--qm', 'QM1', '--ccdt', 'c.json'], env)).toMatchObject({ ccdtUrl: 'c.json', userId: 'u', tls: { cipherSpec: '', keyRepository: 'k' } });
    expect(params(REMOTE, { MQX_CCDT: 'c.json' })).toMatchObject({ host: 'h' });
    expect(params(REMOTE, { MQX_LOCAL: 'true' })).toMatchObject({ host: 'h' });
    expect(problem(['qm', 'show', '--qm', 'QM1'], { MQX_HOST: 'other', MQX_CCDT: 'c.json' })).toContain('cannot be used with');
  });
});

describe('passwords (CLI-013)', () => {
  const sources = (extra: Partial<PasswordSources> = {}): PasswordSources => ({ read: (file) => `from ${file}\r\n`, ask: undefined, ...extra });
  const passwordOf = async (args: string[], env: Environment = {}, from = sources()): Promise<ConnectionParams> => {
    const { connection, values } = connected(['qm', 'show', ...REMOTE, ...args], env);
    expect(JSON.stringify(connection.params)).not.toContain('secret');
    return withPasswords(connection.params, values, from);
  };

  it('come from the option, a file, the environment or a question', async () => {
    const env = { MQX_PASSWORD: 'secret env' };
    expect(await passwordOf(['--user', 'u', '--password', 'secret'], env)).toMatchObject({ password: 'secret' });
    expect(await passwordOf(['--user', 'u', '--password-file', 'f'], env)).toMatchObject({ password: 'from f' });
    expect(await passwordOf(['--user', 'u'], env)).toMatchObject({ password: 'secret env' });
    expect(await passwordOf(['--user', 'u'], {}, sources({ ask: (q) => Promise.resolve(`asked ${q}`) }))).toMatchObject({ password: 'asked Password of u: ' });
    expect(await passwordOf([], env)).not.toHaveProperty('password');
    expect(await passwordOf(['--user', 'u', '--password', ''])).toMatchObject({ password: '' });
  });

  it('never makes a script wait', async () => {
    await expect(passwordOf(['--user', 'u'])).rejects.toThrow('No password for u');
  });

  it('reads the one of the key repository', async () => {
    const tls = ['--tls-cipher', 'X', '--tls-key-repository', 'k'];
    expect(await passwordOf([...tls, '--tls-key-password', 'secret'])).toMatchObject({ tls: { keyRepositoryPassword: 'secret' } });
    expect(await passwordOf(tls, { MQX_TLS_KEY_PASSWORD: 'secret' })).toMatchObject({ tls: { keyRepositoryPassword: 'secret' } });
    expect(await passwordOf([], { MQX_TLS_KEY_PASSWORD: 'secret' })).toMatchObject({ tls: undefined });
  });
});
