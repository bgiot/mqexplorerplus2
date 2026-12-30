/** Finding messages (MSG-020, MSG-024), and choosing those to change (CLI-042 to CLI-045). */
import { compileTextCriterion, keyOf, readHexCriterion, readId, type HexCriterion, type MessageCriteria, type MessageKey, type MessageSummary } from '@mqx/mq-core';
import { EXIT, failure, UsageError } from '../errors.ts';
import type { Exclusive, Options, Values } from '../options.ts';
import type { Context } from './command.ts';

export const CHUNK = 100;

const HEX_PLACES = { data: 'data', 'msg-id': 'msgId', 'correl-id': 'correlId', 'group-id': 'groupId' } as const satisfies Record<string, HexCriterion['in']>;

export const searchOptions = {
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
  const real = time && !Number.isNaN(time.getTime()) && new Date(`${parts?.[1]}T00:00Z`).getUTCDate() === Number(parts?.[2]);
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

export const readLimit = (values: Values): number => values.number('limit', 1, Number.MAX_SAFE_INTEGER) ?? Infinity;

/** The messages that match, in the order of the queue. */
export async function* search({ qm, pause }: Context, queue: string, criteria: MessageCriteria, limit: number): AsyncIterable<MessageSummary[]> {
  let given = 0;
  const id = await qm.startBrowse({ queue, criteria });
  let left = limit;
  let ended = false;
  try {
    while (!ended && left > 0) {
      await pause();
      const chunk = await qm.browseNext(id, CHUNK);
      ended = chunk.end;
      if (chunk.restarted && given > 0) throw failure('The connection was lost, and the last message read is no longer there to go on after it. The result is not complete', EXIT.noConnection);
      const messages = chunk.messages.slice(0, left);
      given += messages.length;
      left -= messages.length;
      yield messages;
    }
  } finally {
    if (!ended) await qm.stopBrowse(id);
  }
}

export const messageOptions = { 'correl-id': { value: 'bytes', help: 'Its correlation ID, when several messages have this message ID' } } as const satisfies Options;

/** An ID typed as an option. */
export function readIdOption(values: Values, name: string): string | undefined {
  const typed = values.text(name);
  const id = typed === undefined ? undefined : readId(typed);
  if (typed !== undefined && !id) throw new UsageError(`${values.label(name)} must be hexadecimal, at most 48 digits`);
  return id;
}

export function readMessageId(text: string): string {
  const id = readId(text);
  if (!id) throw new UsageError(`"${text}" is not a message ID: it must be hexadecimal, at most 48 digits`);
  return id;
}

export type Selection =
  | { kind: 'all' }
  | { kind: 'ids'; msgIds: readonly string[]; correlId: string | undefined }
  | { kind: 'search'; criteria: MessageCriteria; limit: number };

export const allOption = { all: { help: 'All messages of the queue', typedOnly: true } } as const satisfies Options;
const SEARCH = Object.keys(searchOptions);
export const selectionExclusive: Exclusive = [['all', SEARCH]];

/** Undefined when nothing says which messages. */
export function readSelection(values: Values, ids: readonly string[]): Selection | undefined {
  const typed = SEARCH.find((name) => values.isTyped(name));
  if (ids.length > 0) {
    if (typed ?? (values.is('all') ? 'all' : undefined)) throw new UsageError(`Give message IDs or --${typed ?? 'all'}, not both`);
    const msgIds = [...new Set(ids.map(readMessageId))];
    const correlId = readIdOption(values, 'correl-id');
    if (correlId !== undefined && msgIds.length > 1) throw new UsageError('--correl-id goes with one message ID');
    return { kind: 'ids', msgIds, correlId };
  }
  if (values.is('all')) {
    if (typed) throw new UsageError(`Give --all or --${typed}, not both`);
    return { kind: 'all' };
  }
  return SEARCH.some((name) => values.has(name)) ? { kind: 'search', criteria: readCriteria(values), limit: readLimit(values) } : undefined;
}

export interface Chosen extends MessageKey {
  /** Place on the queue, from 1. */
  index: number;
}

/** Every message of the queue. A place on the queue means nothing any more when the browse had to start again. */
async function* browseAll({ qm, pause }: Context, queue: string, criteria: MessageCriteria): AsyncIterable<MessageSummary> {
  const id = await qm.startBrowse({ queue, criteria });
  let ended = false;
  try {
    while (!ended) {
      await pause();
      const chunk = await qm.browseNext(id, CHUNK);
      ended = chunk.end;
      if (chunk.restarted) throw failure('The connection was lost while the messages were looked up. Nothing was changed');
      yield* chunk.messages;
    }
  } finally {
    if (!ended) await qm.stopBrowse(id);
  }
}

/** The messages to change, in the order of the queue. */
export async function choose(context: Context, queue: string, selection: Selection): Promise<{ messages: Chosen[]; leftOut: number }> {
  const messages: Chosen[] = [];
  const add = (m: MessageSummary): void => void messages.push({ index: m.index, ...keyOf(m) });

  if (selection.kind === 'all') {
    for await (const m of browseAll(context, queue, {})) add(m);
    return { messages, leftOut: 0 };
  }

  if (selection.kind === 'ids') {
    const wanted = new Set(selection.msgIds);
    for await (const m of browseAll(context, queue, {})) {
      if (!wanted.has(m.msgId) || (selection.correlId !== undefined && m.correlId !== selection.correlId)) continue;
      wanted.delete(m.msgId); // the first one counts (CLI-031)
      add(m);
      if (wanted.size === 0) break;
    }
    const [missing] = wanted;
    if (missing !== undefined) throw failure(`Message ${missing} is not on ${queue}. Nothing was changed`, EXIT.notFound);
    return { messages, leftOut: 0 };
  }

  const { criteria, limit } = selection;
  let leftOut = 0;
  for await (const m of browseAll(context, queue, criteria)) {
    // CLI-044: in a list these are shown, but nobody looks at them here.
    const unsure = (criteria.text !== undefined && m.preview === undefined) || ((criteria.from !== undefined || criteria.before !== undefined) && m.putTime === undefined);
    if (unsure) {
      leftOut++;
      continue;
    }
    add(m);
    if (messages.length >= limit) break;
  }
  return { messages, leftOut };
}
