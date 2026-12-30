/** Commands about dump files (spec 06, CLI-050). */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { EBCDIC_CCSIDS } from '@mqx/codepages';
import { createLoad, createUnload, type DumpJob } from '@mqx/engine';
import { MAX_CCSID, MAX_TRANSACTION_SIZE, type DumpProgress, type LoadContext, type UnloadFilter } from '@mqx/mq-core';
import { CommandError, failure, toCommandError, UsageError } from '../errors.ts';
import type { Options, Values } from '../options.ts';
import { plain } from '../output.ts';
import { agree, askOptions, dryRunOption } from './change.ts';
import { checkName, exactNames, type Command, type Context } from './command.ts';
import { checkTarget, forceOption } from './files.ts';
import { chosenJson, chosenTable, leftOutNote } from './message-changes.ts';
import { choose, readIdOption, readSelection, searchOptions } from './search.ts';

const toError = (e: unknown) => toCommandError(e).error;

/** Steps a job to its end. When the user stops it, what is not certain is undone first. */
async function run(job: DumpJob, { pause }: Pick<Context, 'pause'>): Promise<{ end: DumpProgress; stopped?: CommandError }> {
  for (;;) {
    try {
      await pause();
    } catch (e) {
      return { end: job.stop(), stopped: toCommandError(e) };
    }
    const end = job.step();
    if (end.end) return { end };
  }
}

/** The error of a job that did not finish, with how far it got. */
function incomplete({ end, stopped }: { end: DumpProgress; stopped?: CommandError }, details: Record<string, string>): CommandError | undefined {
  const problem = end.error ? new CommandError(end.error) : stopped;
  return problem && new CommandError({ ...problem.error, details: { ...problem.error.details, ...details, ...(end.warning ? { Note: end.warning } : {}) } }, problem.exitCode);
}

const DEFAULT_TRANSACTION_SIZE = 100;
const sharedOptions = {
  'transaction-size': { value: 'number', help: `Messages per unit of work; 0 for none (${DEFAULT_TRANSACTION_SIZE})` },
  'ebcdic-ids': { value: 'ccsid', help: 'The IDs are text in this EBCDIC CCSID, such as 500, and ASCII in the file. Damages IDs that are not text' },
} as const satisfies Options;

function readTransactionSize(values: Values): number | undefined {
  return (values.number('transaction-size', 0, MAX_TRANSACTION_SIZE) ?? DEFAULT_TRANSACTION_SIZE) || undefined;
}

function readIdCcsid(values: Values): number | undefined {
  const ccsid = values.number('ebcdic-ids', 1, MAX_CCSID);
  if (ccsid !== undefined && !EBCDIC_CCSIDS.includes(ccsid)) throw new UsageError(`${values.label('ebcdic-ids')} must be one of: ${EBCDIC_CCSIDS.join(', ')}`);
  return ccsid;
}

/** MQENC_NATIVE of the computers MQ clients run on. */
const NATIVE_ENCODING = 546;

function readConversion(values: Values): { ccsid: number; encoding: number } | undefined {
  const ccsid = values.number('convert-to', 0, MAX_CCSID);
  const encoding = values.number('encoding', 0, 2 ** 31 - 1);
  if (ccsid === undefined && values.isTyped('encoding')) throw new UsageError('--encoding goes with --convert-to');
  return ccsid === undefined ? undefined : { ccsid, encoding: encoding ?? NATIVE_ENCODING };
}

function readFilter(values: Values, ids: readonly string[]): UnloadFilter | undefined {
  const search = Object.keys(searchOptions).find((name) => values.isTyped(name));
  if (ids.length > 0) {
    if (values.isTyped('group-id')) throw new UsageError('--group-id cannot be used with message IDs');
    return undefined;
  }
  const filter = { correlId: readIdOption(values, 'correl-id'), groupId: readIdOption(values, 'group-id') };
  if (filter.correlId === undefined && filter.groupId === undefined) return undefined;
  if (search) throw new UsageError(`--${search} cannot be used with ${filter.correlId === undefined ? '--group-id' : '--correl-id'}`);
  return filter;
}

const create: Command = {
  summary: 'Writes messages to a dump file; the whole queue, unless IDs or options choose some',
  names: '<queue> <file> [message ID…]',
  options: {
    'correl-id': { value: 'bytes', help: 'Only messages with this correlation ID' },
    'group-id': { value: 'bytes', help: 'Only messages with this group ID' },
    ...searchOptions,
    text: { ...searchOptions.text, help: 'Only messages whose text matches this regular expression' },
    remove: { help: 'Take the messages off the queue: the file is then the only copy', typedOnly: true },
    'convert-to': { value: 'ccsid', help: "Translate the data to this CCSID, such as 1208; 0 for the queue manager's" },
    encoding: { value: 'number', help: `Encoding for --convert-to (${NATIVE_ENCODING})` },
    'no-header': { help: 'No header at the start of the file: dmpmqmsg refuses such a file' },
    'no-descriptor': { help: 'Without the message descriptors (MQMD)' },
    index: { help: 'Write the number of each message' },
    'as-text': { help: 'Write data as ASCII where it can, not in hexadecimal' },
    'ascii-column': { help: 'Add an ASCII column to the hexadecimal data' },
    ...sharedOptions,
    ...forceOption,
    ...askOptions,
  },
  // A filter on the command line turns off a search of the environment, and the other way round.
  exclusive: Object.keys(searchOptions).map((name) => [name, ['correl-id', 'group-id']] as const),
  asks: (values) => values.is('remove'),
  prepare(values, [name, path, ...ids]) {
    if (name === undefined) throw new UsageError('The queue is missing');
    if (path === undefined) throw new UsageError('The file is missing');
    const queue = checkName('queue', name);
    const file = checkTarget(path, values);
    const filter = readFilter(values, ids);
    const selection = filter ? undefined : readSelection(values, ids);
    const remove = values.is('remove');
    const idCcsid = readIdCcsid(values);
    if (idCcsid !== undefined && values.is('no-descriptor')) throw new UsageError('--ebcdic-ids changes the descriptors, so it cannot be used with --no-descriptor');
    if (!remove && values.isTyped('transaction-size')) throw new UsageError('--transaction-size goes with --remove');
    const transactionSize = remove ? readTransactionSize(values) : undefined;
    const options = {
      remove,
      transactionSize,
      convert: readConversion(values),
      header: !values.is('no-header'),
      messageIndex: values.is('index'),
      descriptor: !values.is('no-descriptor'),
      asciiColumn: values.is('ascii-column'),
      asciiFile: values.is('as-text'),
      idCcsid,
    };
    return async (context) => {
      const { qm, out } = context;
      const chosen = selection && (await choose(context, queue, selection));
      if (chosen?.leftOut) await out.warn(leftOutNote(chosen.leftOut));
      const amount = chosen ? `${chosen.messages.length} message(s)` : filter ? 'the messages with these IDs' : 'all messages';
      const plan = {
        what: `${remove ? 'move' : 'write'} ${amount} of ${queue} to the file ${file}`,
        ...(remove ? { notes: ['The messages will be removed from the queue: the file will be the only copy.'] } : {}),
        json: { queue, file, remove, ...(chosen ? { messages: chosenJson(chosen.messages), leftOut: chosen.leftOut } : {}) },
        ...(chosen?.messages.length ? { details: () => chosenTable(chosen.messages) } : {}),
        asks: remove,
      };
      if (!(await agree(context, values, plan))) return;
      if (!values.is('force') && existsSync(file)) throw failure('The file was made by another program meanwhile');
      const session = await qm.openUnload({ queue, remove, transaction: transactionSize !== undefined, convert: options.convert, ...(chosen ? { keys: chosen.messages } : { filter }) });
      const result = await run(createUnload({ session, path: file, id: randomUUID(), queueManager: qm.info.name, queue, options, toError }), context);
      const { end } = result;
      const problem = incomplete(result, { File: end.messages > 0 ? file : 'none', [remove ? 'Moved to the file' : 'Written']: String(end.messages) });
      if (problem) throw problem;
      if (end.warning) await out.warn(end.warning);
      if (end.unconverted > 0) await out.warn(`${end.unconverted} message(s) could not be converted and were written as they are`);
      await out.object({ queue, file, written: end.messages, removed: remove ? end.messages : 0, unconverted: end.unconverted }, () => `${end.messages} message(s) ${remove ? 'moved' : 'written'} to ${plain(file)}`);
    };
  },
};

function checkDumpFile(file: string): string {
  if (!existsSync(file)) throw new UsageError('The dump file does not exist');
  return file;
}

/** DMP-040. Returns how many messages the file has. */
async function validate(context: Pick<Context, 'pause'>, file: string, idCcsid?: number): Promise<number> {
  const result = await run(createLoad({ path: file, options: { context: 'none', idCcsid }, toError }), context);
  const problem = incomplete(result, { File: file });
  if (problem) throw problem;
  return result.end.messages;
}

const check: Command = {
  summary: 'Checks a dump file; needs no connection',
  names: '<file>',
  options: {},
  offline: true,
  prepare(_values, names) {
    const [path = ''] = exactNames(names, 'file');
    const file = checkDumpFile(path);
    return async (context) => {
      const messages = await validate(context, file);
      await context.out.object({ file, valid: true, messages }, () => `Dump file OK. It contains ${messages} message(s).`);
    };
  },
};

const CONTEXTS = ['all', 'identity', 'default', 'none'] as const satisfies readonly LoadContext[];

const load: Command = {
  summary: 'Puts the messages of a dump file on a queue',
  names: '<queue> <file>',
  options: {
    context: { value: 'choice', help: 'What to keep about the origin of the messages: all, identity, default or none (all)' },
    ...sharedOptions,
    ...dryRunOption,
  },
  prepare(values, names) {
    const [name = '', path = ''] = exactNames(names, 'queue', 'file');
    const queue = checkName('queue', name);
    const file = checkDumpFile(path);
    const options = { context: values.choice('context', CONTEXTS) ?? 'all', transactionSize: readTransactionSize(values), idCcsid: readIdCcsid(values) };
    return async (context) => {
      const total = await validate(context, file, options.idCcsid);
      if (!(await agree(context, values, { what: `load ${total} message(s) from ${file} on ${queue}`, json: { queue, file, messages: total }, asks: false }))) return;
      const session = await context.qm.openLoad({ queue, context: options.context, transaction: options.transactionSize !== undefined });
      const result = await run(createLoad({ path: file, session, options, toError }), context);
      const problem = incomplete(result, { Loaded: `${result.end.messages} of ${total}` });
      if (problem) throw problem;
      await context.out.object({ queue, file, loaded: result.end.messages }, () => `${result.end.messages} message(s) loaded on ${queue}`);
    };
  },
};

export const dumpCommands = { 'dumps create': create, 'dumps check': check, 'dumps load': load } satisfies Record<string, Command>;
