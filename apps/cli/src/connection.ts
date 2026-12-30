/** The connection, which is always given with the command (CLI-010 to CLI-015). */
import { readFile } from 'node:fs/promises';
import { readClientChoice } from '@mqx/engine';
import type { ClientChoice, ConnectionParams, TlsOptions } from '@mqx/mq-core';
import { UsageError } from './errors.ts';
import type { Exclusive, Options, Values } from './options.ts';
import { readStdin } from './terminal.ts';

export const connectionOptions = {
  qm: { value: 'name', help: 'Queue manager (required)' },
  host: { value: 'name', help: 'Host of the queue manager' },
  port: { value: 'number', help: 'Port (1414)' },
  channel: { value: 'name', help: 'Server-connection channel' },
  ccdt: { value: 'url or file', help: 'Client channel definition table, instead of host, port and channel' },
  local: { help: 'Queue manager on this computer, instead of host, port and channel' },
  user: { value: 'id', help: 'User ID; without it, the user who is logged on' },
  password: { value: 'text', help: 'Password. Other users of this computer may be able to see it in the list of programs; a file or MQX_PASSWORD is safer' },
  'password-file': { value: 'file', help: 'File with the password; - for the standard input' },
  'tls-cipher': { value: 'name', help: 'TLS cipher spec, for example ANY_TLS12_OR_HIGHER' },
  'tls-key-repository': { value: 'file', help: 'Key repository (.kdb or .p12)' },
  'tls-key-password': { value: 'text', help: 'Password of the key repository; the remark about --password applies' },
  'tls-key-password-file': { value: 'file', help: 'File with that password' },
  'tls-certificate': { value: 'label', help: 'Label of the client certificate' },
  'tls-peer': { value: 'name', help: 'What the certificate of the queue manager must say (SSLPEER)' },
  'tls-fips': { help: 'Only FIPS-certified ciphers' },
  exit: { value: 'library(entry)', help: 'Security exit' },
  'exit-data': { value: 'text', help: 'Data for the security exit' },
  'connect-timeout': { value: 'seconds', help: 'Longest time to connect (60)' },
  'avoid-pcf': { help: 'Read queues without the command server' },
  'mq-client': { value: 'choice', help: 'IBM MQ client: auto, installed or a folder (auto)' },
} as const satisfies Options;

export interface Connection {
  /** Without passwords: see `withPasswords`. */
  params: ConnectionParams;
  timeoutSeconds: number;
  avoidPcf: boolean;
  client: ClientChoice;
}

const REMOTE_ONLY = Object.keys(connectionOptions).filter((name) => !['qm', 'local', 'connect-timeout', 'avoid-pcf', 'mq-client'].includes(name));

const IN_CCDT = ['host', 'port', 'channel', 'exit', 'exit-data', 'tls-cipher', 'tls-peer'];

export const exclusiveOptions: Exclusive = [
  ['local', REMOTE_ONLY],
  ['ccdt', IN_CCDT],
  ['password', ['password-file']],
  ['tls-key-password', ['tls-key-password-file']],
];

function readTls(values: Values): TlsOptions | undefined {
  const given = Object.keys(connectionOptions).filter((name) => name.startsWith('tls-') && values.has(name) && (!name.startsWith('tls-key-password') || values.isTyped(name)));
  if (given.length === 0) return undefined;
  const cipherSpec = values.filled('tls-cipher');
  const keyRepository = values.filled('tls-key-repository');
  const ccdt = values.has('ccdt');
  if (keyRepository === undefined) throw new UsageError('TLS needs --tls-key-repository');
  if (ccdt && cipherSpec !== undefined) throw new UsageError('With --ccdt the cipher comes from the table: leave out --tls-cipher');
  if (!ccdt && cipherSpec === undefined) throw new UsageError('TLS needs --tls-cipher');
  if (ccdt && values.has('tls-peer')) throw new UsageError('With --ccdt the peer name comes from the table: leave out --tls-peer');
  return {
    cipherSpec: cipherSpec ?? '',
    keyRepository,
    certificateLabel: values.filled('tls-certificate'),
    peerName: values.filled('tls-peer'),
    fips: values.is('tls-fips'),
  };
}

function readParams(values: Values): ConnectionParams {
  const queueManager = values.filled('qm');
  if (queueManager === undefined) throw new UsageError('--qm is missing: every command needs its connection');
  if (values.is('local')) {
    const wrong = REMOTE_ONLY.find((name) => values.has(name));
    if (wrong) throw new UsageError(`--${wrong} cannot be used with --local`);
    return { kind: 'local', queueManager };
  }
  const userId = values.filled('user');
  if (userId === undefined && (values.isTyped('password') || values.isTyped('password-file'))) throw new UsageError('A password needs --user');
  if (values.has('password') && values.has('password-file')) throw new UsageError('Use --password or --password-file, not both');
  if (values.has('tls-key-password') && values.has('tls-key-password-file')) throw new UsageError('Use --tls-key-password or --tls-key-password-file, not both');
  if (values.text('password-file') === '-' && values.text('tls-key-password-file') === '-') throw new UsageError('Only one password can come from the standard input');
  const common = { kind: 'remote' as const, queueManager, userId, tls: readTls(values) };
  const ccdtUrl = values.filled('ccdt');
  if (ccdtUrl !== undefined) {
    const wrong = ['host', 'port', 'channel', 'exit', 'exit-data'].find((name) => values.has(name));
    if (wrong) throw new UsageError(`--${wrong} cannot be used with --ccdt`);
    return { ...common, ccdtUrl };
  }
  const host = values.filled('host');
  const channel = values.filled('channel');
  if (host === undefined || channel === undefined) throw new UsageError('Give --host and --channel, or --ccdt, or --local');
  const exit = values.filled('exit');
  if (exit === undefined && values.has('exit-data')) throw new UsageError('--exit-data needs --exit');
  return { ...common, host, channel, port: values.number('port', 1, 65_535) ?? 1414, ...(exit === undefined ? {} : { securityExit: { name: exit, data: values.text('exit-data') } }) };
}

export function readConnection(values: Values): Connection {
  return {
    params: readParams(values),
    timeoutSeconds: values.number('connect-timeout', 1, 3600) ?? 60,
    avoidPcf: values.is('avoid-pcf'),
    client: readClientChoice(values.filled('mq-client') ?? 'auto'),
  };
}

/** Where a password can come from, so this can be tested without a terminal. */
export interface PasswordSources {
  /** The text of a file; `-` is the standard input. */
  read(file: string): string | Promise<string>;
  /** Asks without showing what is typed; undefined when there is no terminal. */
  ask: ((question: string) => Promise<string>) | undefined;
}

export const readPasswordFile = async (file: string): Promise<string> => {
  try {
    return (await (file === '-' ? readStdin() : readFile(file))).toString('utf8');
  } catch (e) {
    throw new UsageError(`The password file cannot be read (${e instanceof Error && 'code' in e ? String(e.code) : 'unknown error'})`);
  }
};

async function given(values: Values, name: string, sources: PasswordSources): Promise<string | undefined> {
  const text = values.text(name);
  if (text !== undefined) return text;
  const file = values.text(`${name}-file`);
  // Editors end the last line; that is not a part of the password.
  if (file !== undefined) return (await sources.read(file)).replace(/^\ufeff/u, '').replace(/\r?\n$/u, '');
  return undefined;
}

/** CLI-013 */
export async function withPasswords(params: ConnectionParams, values: Values, sources: PasswordSources): Promise<ConnectionParams> {
  if (params.kind === 'local') return params;
  const keyRepositoryPassword = params.tls && (await given(values, 'tls-key-password', sources));
  const tls = params.tls && { ...params.tls, keyRepositoryPassword };
  if (params.userId === undefined) return { ...params, tls };
  const password = (await given(values, 'password', sources)) ?? (await sources.ask?.(`Password of ${params.userId}: `));
  if (password === undefined) throw new UsageError(`No password for ${params.userId}: use --password, --password-file or the variable MQX_PASSWORD`);
  return { ...params, password, tls };
}
