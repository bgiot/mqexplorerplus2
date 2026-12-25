/** Commands about messages that only read (spec 05, CLI-030 to CLI-033). */
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { CsvExports, csvHeader, csvRow, decodeTextFile } from '@mqx/engine';
import {
  compileTextCriterion,
  readHexCriterion,
  readId,
  type HexCriterion,
  type MessageBody,
  type MessageCriteria,
  type MessageSummary,
} from '@mqx/mq-core';
import { parseMessage, readDefinition, type ResultNode } from '@mqx/parser';
import { EXIT, failure, UsageError } from '../errors.ts';
import type { Options, Values } from '../options.ts';
import { hexDump, plain, type Column } from '../output.ts';
import { checkName, exactNames, type Command, type Context } from './command.ts';

const CHUNK = 100;
/** The most MQ allows. */
const MAX_BYTES = 100 * 1024 * 1024;

const HEX_PLACES = { data: 'data', 'msg-id': 'msgId', 'correl-id': 'correlId', 'group-id': 'groupId' } as const satisfies Record<string, HexCriterion['in']>;

const searchOptions = {
  text: { value: 'expression', help: 'Only messages whose text matches this regular expression; those without text always match' },
  hex: { value: 'bytes', help: 'Only messages with these bytes, in hexadecimal' },
  'hex-in': { value: 'place', help: `Where to look for them: ${Object.keys(HEX_PLACES).join(', ')} (data)` },
  priority: { value: '0-9', help: 'Only this priority' },
  from: { value: 'time', help: 'Put at or after: 2026-12-25, "2026-12-25 14:30" or 2026-12-25T13:30Z' },
  before: { value: 'time', help: 'Put before' },
  limit: { value: 'number', help: 'Stop after this number of messages found' },
} as const satisfies Options;

/** Milliseconds since 1970. Local time unless the text has a time zone (CLI-033). */
export function readTime(name: string, text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  const parts = /^(\d{4}-\d\d-(\d\d))(?:[T ](\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?)(Z|[+-]\d\d:\d\d)?)?$/iu.exec(text.trim());
  const time = parts ? new Date(`${parts[1]}T${parts[3] ?? '00:00'}${parts[4]?.toUpperCase() ?? ''}`) : undefined;
  // 30 February would become a day in March.
  const real = time && !Number.isNaN(time.getTime()) && (parts?.[4] !== undefined || time.getDate() === Number(parts?.[2]));
  if (!real) throw new UsageError(`--${name} must be a date, or a date and time, such as 2026-12-25 or "2026-12-25 14:30"`);
  return time.getTime();
}

export function readCriteria(values: Values): MessageCriteria {
  const text = values.filled('text');
  try {
    compileTextCriterion(text);
  } catch {
    throw new UsageError('--text is not a valid regular expression');
  }
  const typed = values.text('hex');
  const digits = typed === undefined ? undefined : readHexCriterion(typed);
  if (typed !== undefined && digits === undefined) throw new UsageError('--hex must be whole bytes in hexadecimal, such as c1c2');
  const place = values.choice('hex-in', Object.keys(HEX_PLACES) as (keyof typeof HEX_PLACES)[]);
  if (place && digits === undefined) throw new UsageError('--hex-in needs --hex');
  return {
    text,
    hex: digits === undefined ? undefined : { in: HEX_PLACES[place ?? 'data'], digits },
    priority: values.number('priority', 0, 9),
    from: readTime('from', values.text('from')),
    before: readTime('before', values.text('before')),
  };
}

const readLimit = (values: Values): number => values.number('limit', 1, Number.MAX_SAFE_INTEGER) ?? Infinity;

/** The messages that match, in the order of the queue. */
async function* search({ qm, pause }: Context, queue: string, criteria: MessageCriteria, limit: number): AsyncIterable<MessageSummary[]> {
  const id = await qm.startBrowse({ queue, criteria });
  let left = limit;
  let ended = false;
  try {
    while (!ended && left > 0) {
      await pause();
      const chunk = await qm.browseNext(id, CHUNK);
      ended = chunk.end;
      const messages = chunk.messages.slice(0, left);
      left -= messages.length;
      yield messages;
    }
  } finally {
    if (!ended) await qm.stopBrowse(id);
  }
}

const isoTime = (time: number | undefined): string | undefined => (time === undefined ? undefined : new Date(time).toISOString());
const forJson = ({ putTime, ...m }: MessageSummary) => ({ ...m, putTime: isoTime(putTime) });

/** In local time, like the app shows it. */
function localTime(iso: string | undefined): string | undefined {
  if (iso === undefined) return undefined;
  const d = new Date(iso);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

const PREVIEW = 60;

const columns: Column<ReturnType<typeof forJson>>[] = [
  { title: '#', value: (m) => m.index, right: true },
  { title: 'Put time', value: (m) => localTime(m.putTime) },
  { title: 'Message ID', value: (m) => m.msgId },
  { title: 'Length', value: (m) => m.length, right: true },
  { title: 'Format', value: (m) => m.format },
  { title: 'Priority', value: (m) => m.priority, right: true },
  { title: 'Text', value: (m) => (m.preview && m.preview.length > PREVIEW ? `${m.preview.slice(0, PREVIEW)}…` : m.preview) },
];

const messageOptions = { 'correl-id': { value: 'bytes', help: 'Its correlation ID, when several messages have this message ID' } } as const satisfies Options;

interface Wanted {
  queue: string;
  msgId: string;
  correlId: string | undefined;
}

function readWanted(values: Values, names: readonly string[]): Wanted {
  const [queue = '', id = ''] = exactNames(names, 'queue', 'message ID');
  const msgId = readId(id);
  if (!msgId) throw new UsageError('The message ID must be hexadecimal, at most 48 digits');
  const typed = values.text('correl-id');
  const correlId = typed === undefined ? undefined : readId(typed);
  if (typed !== undefined && !correlId) throw new UsageError('--correl-id must be hexadecimal, at most 48 digits');
  return { queue: checkName('queue', queue), msgId, correlId };
}

const gone = ({ queue, msgId }: Wanted) => failure(`Message ${msgId} is not on ${queue}`, EXIT.notFound);

/** CLI-031 */
async function find(context: Context, wanted: Wanted): Promise<MessageSummary> {
  const { queue, msgId, correlId } = wanted;
  for await (const messages of search(context, queue, { hex: { in: 'msgId', digits: msgId } }, Infinity)) {
    const found = messages.find((m) => correlId === undefined || m.correlId === correlId);
    if (found) return found;
  }
  throw gone(wanted);
}

async function read(context: Context, wanted: Wanted): Promise<{ message: MessageSummary; body: MessageBody }> {
  const message = await find(context, wanted);
  const body = await context.qm.readMessage(wanted.queue, message, MAX_BYTES);
  if (!body) throw gone(wanted);
  return { message, body };
}

const fileFailure = (what: string, e: unknown) => failure(`${what}${e instanceof Error && 'code' in e ? ` (${String(e.code)})` : ''}`);

const forceOption = { force: { help: 'Replace the file if it exists' } } as const satisfies Options;

/** CLI-024. Known before connecting, so that a long search is not for nothing. */
function checkTarget(file: string, values: Values): string {
  if (file.trim() === '') throw new UsageError('The name of the file is empty');
  if (!values.is('force') && existsSync(file)) throw new UsageError('The file exists already; --force replaces it');
  return file;
}

const list: Command = {
  summary: 'Lists the messages of a queue, or searches them',
  names: '<queue>',
  options: searchOptions,
  prepare(values, names) {
    const [queue = ''] = exactNames(names, 'queue');
    checkName('queue', queue);
    const criteria = readCriteria(values);
    const limit = readLimit(values);
    return (context) => {
      const parts = async function* () {
        for await (const messages of search(context, queue, criteria, limit)) yield messages.map(forJson);
      };
      return context.out.list(columns, parts());
    };
  },
};

const show: Command = {
  summary: 'Shows the text of a message, or its bytes when it has no text',
  names: '<queue> <message ID>',
  options: { ...messageOptions, output: { value: 'file', help: 'Write the bytes of the message, unchanged, to this file' }, ...forceOption },
  prepare(values, names) {
    const wanted = readWanted(values, names);
    const output = values.text('output');
    const file = output === undefined ? undefined : checkTarget(output, values);
    return async (context) => {
      const { message, body } = await read(context, wanted);
      if (file !== undefined) {
        try {
          await writeFile(file, body.data, { flag: values.is('force') ? 'w' : 'wx' });
        } catch (e) {
          throw fileFailure('The file could not be written', e);
        }
        await context.out.object({ file, length: body.length }, () => `${body.length} bytes written to ${plain(file)}`);
      } else if (context.out.json) {
        const { preview: _, ...summary } = forJson(message);
        await context.out.object({ ...summary, text: body.text, hex: Buffer.from(body.data).toString('hex') }, () => '');
      } else await context.out.text(body.text ?? `${hexDump(body.data)}\n`);
    };
  },
};

const properties: Command = {
  summary: 'Shows the descriptor (MQMD) and the properties of a message',
  names: '<queue> <message ID>',
  options: messageOptions,
  prepare(values, names) {
    const wanted = readWanted(values, names);
    return async (context) => {
      const found = await context.qm.readProperties(wanted.queue, await find(context, wanted));
      if (!found) throw gone(wanted);
      await context.out.object(found, () => {
        const fields = found.descriptor.map((f) => [f.name, f.value + (f.meaning ? `  (${f.meaning})` : '')]);
        const own = found.properties.map((p) => [p.name, `${p.value}  (${p.type})`]);
        const width = Math.max(...[...fields, ...own].map(([name = '']) => name.length));
        const lines = (rows: string[][]) => rows.map(([name = '', value = '']) => `${plain(name).padEnd(width)}  ${plain(value)}`.trimEnd());
        return [...lines(fields), ...(own.length > 0 ? ['', 'Properties', ...lines(own)] : [])].join('\n');
      });
    };
  },
};

function* treeLines(nodes: readonly ResultNode[], depth: number): Iterable<string> {
  for (const node of nodes) {
    yield `${'  '.repeat(depth)}${node.label}${node.value === undefined ? '' : `: ${node.value}`}${node.error === undefined ? '' : `  [${node.error}]`}`;
    yield* treeLines(node.children, depth + 1);
  }
}

const parse: Command = {
  summary: 'Splits the text of a message with a parser definition',
  names: '<queue> <message ID>',
  options: { ...messageOptions, definition: { value: 'file', help: 'Parser definition (.mpd), required' } },
  prepare(values, names) {
    const wanted = readWanted(values, names);
    const file = values.filled('definition');
    if (file === undefined) throw new UsageError('--definition is missing');
    if (!existsSync(file)) throw new UsageError('The file with the definition does not exist');
    return async (context) => {
      let source: string;
      try {
        source = decodeTextFile(await readFile(file));
      } catch (e) {
        throw fileFailure('The definition could not be read', e);
      }
      const { definition, problems } = readDefinition(source);
      if (!definition) throw failure(`The definition has errors:\n${problems.filter((p) => p.severity === 'error').map((p) => `  line ${p.line}: ${p.message}`).join('\n')}`);
      const { body } = await read(context, wanted);
      if (body.text === undefined) throw failure('This message has no text to parse: its format is not MQSTR');
      const result = parseMessage(definition, body.text);
      await context.out.object(result, () => [...[...treeLines(result.nodes, 0)].map(plain), ...(result.unparsed ? ['', `Unparsed: ${plain(result.unparsed)}`] : [])].join('\n'));
      if (result.error !== undefined) throw failure(`The message does not fit the definition: ${result.error}`);
    };
  },
};

const exportCsv: Command = {
  summary: 'Writes messages to a CSV file',
  names: '<queue> <file>',
  options: { ...searchOptions, 'with-hex': { help: 'Add the CCSID, the encoding and the bytes in hexadecimal' }, ...forceOption },
  prepare(values, names) {
    const [queue = '', path = ''] = exactNames(names, 'queue', 'file');
    checkName('queue', queue);
    const file = checkTarget(path, values);
    const criteria = readCriteria(values);
    const limit = readLimit(values);
    const withHex = values.is('with-hex');
    return async (context) => {
      const files = new CsvExports();
      const onFile = async <T>(what: string, op: Promise<T>): Promise<T> => {
        try {
          return await op;
        } catch (e) {
          throw fileFailure(what, e);
        }
      };
      let written = 0;
      let missed = 0;
      let exportId: string | undefined;
      try {
        for await (const messages of search(context, queue, criteria, limit)) {
          exportId ??= (await onFile('The file could not be created', files.start(file, withHex, csvHeader(withHex)))).exportId;
          for (let done = 0; done < messages.length; ) {
            await context.pause();
            const bodies = await context.qm.readBodies(queue, messages.slice(done));
            for (const body of bodies) {
              const message = messages[done++];
              if (body && message) {
                await onFile('The file could not be written', files.append(exportId, csvRow(message, body, withHex)));
                written++;
              } else missed++;
            }
          }
        }
        if (exportId === undefined) return;
        if (!values.is('force') && existsSync(file)) throw failure('The file was made by another program meanwhile');
        await onFile('The file could not be saved', files.finish(exportId, true));
      } catch (e) {
        await files.abandonAll();
        throw e;
      }
      if (missed > 0) await context.out.warn(`${missed} message(s) left the queue before they could be read`);
      await context.out.object({ file, written, missed }, () => `${written} message(s) written to ${plain(file)}`);
    };
  },
};

export const messageCommands = {
  'messages list': list,
  'messages show': show,
  'messages properties': properties,
  'messages parse': parse,
  'messages export': exportCsv,
} satisfies Record<string, Command>;
