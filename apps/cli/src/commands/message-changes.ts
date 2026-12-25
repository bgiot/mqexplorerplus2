/** Commands that put, copy, move and delete messages (spec 05 §5, §7, CLI-042 to CLI-049). */
import { randomBytes } from 'node:crypto';
import { decodeTextFile, isSurelyText, splitLines } from '@mqx/engine';
import type { PERSISTENCES} from '@mqx/mq-core';
import { isPropertyValue, MAX_CCSID, PROPERTY_NAME, PUT_TYPES, type MessageProperty, type PutOptions } from '@mqx/mq-core';
import { failure, UsageError } from '../errors.ts';
import type { Values } from '../options.ts';
import { table } from '../output.ts';
import { agree, askOptions, counting, dryRunOption } from './change.ts';
import { checkName, exactNames, type Command, type Context } from './command.ts';
import { checkSource, readSource } from './files.ts';
import { allOption, choose, CHUNK, messageOptions, readIdOption, readSelection, searchOptions, selectionExclusive, type Chosen, type Selection } from './search.ts';

const PROPERTY_KINDS = ['text', 'integer', 'decimal', 'boolean'] as const;
type PropertyKind = (typeof PROPERTY_KINDS)[number];

function typeOf(kind: PropertyKind, value: string): Pick<MessageProperty, 'type' | 'value'> {
  switch (kind) {
    case 'text':
      return { type: 'string', value };
    case 'integer':
      return { type: isPropertyValue('i4', value) ? 'i4' : 'i8', value };
    case 'decimal':
      return { type: 'r8', value };
    case 'boolean':
      return { type: 'boolean', value: value === 'true' ? '1' : value === 'false' ? '0' : value };
  }
}

/** `name=value` or `name:type=value` (MSG-069). */
export function readProperty(text: string): MessageProperty {
  const [, name = '', kindText = 'text', value = ''] = /^([^:=]*)(?::([^=]*))?=(.*)$/su.exec(text) ?? [];
  const kind = PROPERTY_KINDS.find((k) => k === kindText);
  if (!kind) throw new UsageError(`The type of a property is one of: ${PROPERTY_KINDS.join(', ')}`);
  if (!PROPERTY_NAME.test(name)) throw new UsageError(`"${text}" is not a property: give name=value. A name has letters, digits and _, and does not start with a digit or JMS`);
  const property = { name, ...typeOf(kind, value) };
  if (!isPropertyValue(property.type, property.value)) throw new UsageError(`The value of the property ${name} is not valid for the type ${kind}`);
  return property;
}

/** The longest MQ allows, in tenths of a second. */
const MAX_EXPIRY = 999_999_999;

const objectName = (values: Values, name: string): string | undefined => {
  const text = values.filled(name);
  if (text !== undefined && !/^[\w./%]{1,48}$/u.test(text)) throw new UsageError(`${values.label(name)} is not a valid name`);
  return text;
};

/** As MQ makes them in v1: 16 random bytes, and the first 8 again (MSG-063). */
function newCorrelId(): string {
  const id = randomBytes(16).toString('hex');
  return id + id.slice(0, 16);
}

export function readPutOptions(values: Values): PutOptions {
  const expiryText = values.filled('expiry');
  const expiry = expiryText === undefined ? undefined : Math.round(Number(expiryText) * 10);
  if (expiry !== undefined && !(/^\d+(?:\.\d)?$/u.test(expiryText ?? '') && expiry > 0 && expiry <= MAX_EXPIRY)) throw new UsageError(`${values.label('expiry')} must be a number of seconds, such as 30 or 0.5`);
  const type = values.choice('type', PUT_TYPES);
  const replyToQueue = objectName(values, 'reply-to-queue');
  const replyToQueueManager = objectName(values, 'reply-to-queue-manager');
  if (type === 'request' && replyToQueue === undefined) throw new UsageError('A request needs --reply-to-queue');
  if (replyToQueueManager !== undefined && replyToQueue === undefined) throw new UsageError('--reply-to-queue-manager needs --reply-to-queue');
  const format = values.text('format')?.trimEnd();
  if (format !== undefined && !/^[ -~]{0,8}$/u.test(format)) throw new UsageError(`${values.label('format')} has at most 8 letters, digits or signs`);
  const properties = values.list('property').map(readProperty);
  const twice = properties.find((p, i) => properties.findIndex((q) => q.name === p.name) !== i);
  if (twice) throw new UsageError(`The property ${twice.name} is there twice`);
  const persistence = values.choice('persistence', ['queue', 'yes', 'no'] as const);
  return {
    priority: values.number('priority', 0, 9) ?? 5,
    ccsid: values.number('ccsid', 1, MAX_CCSID) ?? 1208,
    correlId: values.text('correl-id') === 'new' ? newCorrelId() : readIdOption(values, 'correl-id'),
    format,
    persistence: persistence && ({ queue: 'queue', yes: 'persistent', no: 'notPersistent' } as const satisfies Record<string, (typeof PERSISTENCES)[number]>)[persistence],
    expiry,
    type,
    replyToQueue,
    replyToQueueManager,
    properties: properties.length > 0 ? properties : undefined,
  };
}

/** The most MQ allows. */
const MAX_BYTES = 100 * 1024 * 1024;

const CONTENT = ['message', 'file', 'lines'] as const;

type Content = { texts: string[] } | { data: Uint8Array };

const put: Command = {
  summary: 'Puts messages on a queue',
  names: '<queue>',
  options: {
    message: { value: 'text', help: 'Text of one message' },
    file: { value: 'file', help: 'A whole file as one message; - for the standard input' },
    lines: { value: 'file', help: 'Each line of a text file as a message; - for the standard input' },
    'skip-blank': { help: 'With --lines: no messages for blank lines' },
    as: { value: 'kind', help: 'With --file: text (written in --ccsid) or bytes (unchanged). By default, text when it surely is' },
    priority: { value: '0-9', help: 'Priority (5)' },
    ccsid: { value: 'number', help: 'Character set of the messages (1208, which is UTF-8)' },
    format: { value: 'name', help: 'Format (MQSTR for text)' },
    'correl-id': { value: 'bytes', help: 'Correlation ID in hexadecimal, or "new" to make one' },
    persistence: { value: 'choice', help: 'queue (as the queue says), yes or no (queue)' },
    expiry: { value: 'seconds', help: 'Lifetime; without it the messages never expire' },
    type: { value: 'type', help: `${PUT_TYPES.join(', ')} (datagram)` },
    'reply-to-queue': { value: 'name', help: 'Queue for replies; required for a request' },
    'reply-to-queue-manager': { value: 'name', help: 'Queue manager for replies' },
    property: { value: 'name=value', help: 'Message property; name:type=value has the type text, integer, decimal or boolean', multiple: true },
    ...dryRunOption,
  },
  exclusive: [
    ['message', ['file', 'lines']],
    ['file', ['lines']],
  ],
  prepare(values, names) {
    const [queue = ''] = exactNames(names, 'queue');
    checkName('queue', queue);
    const options = readPutOptions(values);
    const [source, ...more] = CONTENT.filter((name) => values.has(name));
    if (!source || more.length > 0) throw new UsageError('Give one of --message, --file and --lines');
    if (source !== 'lines' && values.isTyped('skip-blank')) throw new UsageError('--skip-blank goes with --lines');
    if (source !== 'file' && values.isTyped('as')) throw new UsageError('--as goes with --file');
    const as = values.choice('as', ['text', 'bytes'] as const);
    const given = values.text(source) ?? '';
    if (source === 'message' && given === '') throw new UsageError('The text of the message is empty');
    if (source !== 'message') checkSource(given, values);

    async function read(): Promise<Content> {
      if (source === 'message') return { texts: [given] };
      const data = await readSource(given);
      if (source === 'lines') {
        const lines = splitLines(decodeTextFile(data));
        return { texts: values.is('skip-blank') ? lines.filter((line) => line.trim() !== '') : lines };
      }
      if (data.length > MAX_BYTES) throw failure('The file is too large: a message has at most 100 MB');
      return as === 'text' || (as === undefined && isSurelyText(data)) ? { texts: [decodeTextFile(data)] } : { data };
    }

    return async (context) => {
      const content = await read();
      const total = 'data' in content ? 1 : content.texts.length;
      const kind = 'data' in content ? ` of ${content.data.length} bytes` : '';
      if (!(await agree(context, values, { what: `put ${total} message(s)${kind} on ${queue}`, json: { queue, put: total }, asks: false }))) return;
      const count = await counting('Put', async (add) => {
        if ('data' in content) add(await context.qm.putMessages({ ...options, queue, texts: [], data: content.data }));
        else {
          for (let at = 0; at < content.texts.length; at += CHUNK) {
            await context.pause();
            add(await putSome(context, { ...options, queue, texts: content.texts.slice(at, at + CHUNK) }, add));
          }
        }
      });
      await context.out.object({ queue, put: count, ...(options.correlId === undefined ? {} : { correlId: options.correlId }) }, () => `${count} message(s) put on ${queue}`);
    };
  },
};

/** An error of the queue manager says how many of this group are on the queue already. */
async function putSome({ qm }: Context, request: Parameters<Context['qm']['putMessages']>[0], add: (n: number) => void): Promise<number> {
  try {
    return await qm.putMessages(request);
  } catch (e) {
    const inner = typeof e === 'object' && e !== null && 'error' in e ? (e.error as { details?: Record<string, string> }) : undefined;
    add(Number(inner?.details?.['Put'] ?? 0));
    throw e;
  }
}

const chosenColumns = [
  { title: '#', value: (m: Chosen) => m.index, right: true },
  { title: 'Message ID', value: (m: Chosen) => m.msgId },
  { title: 'Correlation ID', value: (m: Chosen) => m.correlId },
];
export const chosenTable = (messages: readonly Chosen[]): string => table(chosenColumns, messages);
export const chosenJson = (messages: readonly Chosen[]) => messages.map(({ index, msgId, correlId }) => ({ index, msgId, correlId }));

export const leftOutNote = (n: number): string => `${n} message(s) without a text or a put time were left out, as it is not known whether they match.`;

const which = { ...messageOptions, ...searchOptions, text: { ...searchOptions.text, help: 'Only messages whose text matches this regular expression' }, ...allOption } as const;

function readWhich(values: Values, ids: readonly string[]): Selection {
  const selection = readSelection(values, ids);
  if (!selection) throw new UsageError('Say which messages: message IDs, search options, or --all');
  return selection;
}

interface Work {
  queue: string;
  selection: Selection;
  values: Values;
  asks: boolean;
  /** Tells messages with the same IDs apart. */
  apart: boolean;
  what: (n: number) => string;
  /** Name of the count in the results. */
  done: 'copied' | 'moved' | 'deleted';
  json: object;
  /** One group. Returns how many. */
  act: (context: Context, messages: Chosen[]) => Promise<number>;
}

async function changeMessages(context: Context, work: Work): Promise<void> {
  const { queue, done } = work;
  const { messages, leftOut } = await choose(context, queue, work.selection, work.apart);
  if (leftOut > 0) await context.out.warn(leftOutNote(leftOut));
  const plan = {
    what: work.what(messages.length),
    json: { ...work.json, messages: chosenJson(messages), leftOut },
    details: () => (messages.length > 0 ? chosenTable(messages) : ''),
    asks: work.asks && messages.length > 0,
  };
  if (!(await agree(context, work.values, plan))) return;
  const count = await counting(done.charAt(0).toUpperCase() + done.slice(1), async (add) => {
    for (let at = 0; at < messages.length; at += CHUNK) {
      await context.pause();
      add(await work.act(context, messages.slice(at, at + CHUNK)));
    }
  });
  const missed = messages.length - count;
  if (missed > 0) await context.out.warn(`${missed} message(s) had left the queue already`);
  await context.out.object({ ...work.json, [done]: count, missed, leftOut }, () => `${count} message(s) ${done}`);
}

function forward(copy: boolean): Command {
  return {
    summary: `${copy ? 'Copies' : 'Moves'} messages to another queue of the queue manager`,
    names: '<queue> <destination> [message ID…]',
    options: { ...which, ...(copy ? dryRunOption : askOptions) },
    exclusive: selectionExclusive,
    asks: () => !copy,
    prepare(values, [queue, destination, ...ids]) {
      if (queue === undefined) throw new UsageError('The queue is missing');
      if (destination === undefined) throw new UsageError('The destination is missing');
      checkName('queue', queue);
      checkName('queue', destination);
      if (queue === destination) throw new UsageError('The destination is the same queue');
      const selection = readWhich(values, ids);
      return (context) =>
        changeMessages(context, {
          queue,
          selection,
          values,
          asks: !copy,
          apart: copy,
          what: (n) => `${copy ? 'copy' : 'move'} ${n} message(s) from ${queue} to ${destination}`,
          done: copy ? 'copied' : 'moved',
          json: { queue, destination },
          act: ({ qm }, messages) => qm.forwardMessages(queue, messages, destination, copy),
        });
    },
  };
}

const remove: Command = {
  summary: 'Deletes messages',
  names: '<queue> [message ID…]',
  options: { ...which, ...askOptions },
  exclusive: selectionExclusive,
  asks: () => true,
  prepare(values, [queue, ...ids]) {
    if (queue === undefined) throw new UsageError('The queue is missing');
    checkName('queue', queue);
    const selection = readWhich(values, ids);
    return (context) =>
      changeMessages(context, {
        queue,
        selection,
        values,
        asks: true,
        apart: false,
        what: (n) => `delete ${n} message(s) from ${queue}`,
        done: 'deleted',
        json: { queue },
        act: ({ qm }, messages) => qm.deleteMessages(queue, messages),
      });
  },
};

export const messageChangeCommands = {
  'messages put': put,
  'messages copy': forward(true),
  'messages move': forward(false),
  'messages delete': remove,
} satisfies Record<string, Command>;
