/** Commands that change queues, channels and listeners (spec 04 §2.3, §3.3, §4.2, CLI-047, CLI-048). */
import {
  canChangeChannel,
  canChangeListener,
  canChangeQueue,
  canEmptyQueue,
  isSystemObjectName,
  MAX_SEQUENCE_NUMBER,
  type ChannelChange,
  type ChannelRow,
  type ListenerChange,
  type ListenerRow,
  type MqError,
  type QueueManagerConnection,
  type QueueRow,
} from '@mqx/mq-core';
import type { CommandError} from '../errors.ts';
import { failure, notFound, toCommandError, UsageError } from '../errors.ts';
import type { Values } from '../options.ts';
import { agree, askOptions, counting, doSome, dryRunOption, isLost } from './change.ts';
import { checkName, type Command, type Context, type ObjectType } from './command.ts';

type Row = { name: string; deleted?: boolean; error?: MqError; type?: string };

interface ObjectChange<R extends Row> {
  type: ObjectType;
  /** Such as `stop`, for `stop channel(s) A, B`. */
  verb: string;
  /** Such as `stopped`. */
  done: string;
  asks: boolean;
  describe(qm: QueueManagerConnection, names: string[]): Promise<R[]>;
  applies(row: R): boolean;
  notes?(rows: readonly R[], qm: QueueManagerConnection): string[];
  /** Returns how many messages it deleted, when it counts them. */
  act(context: Context, row: R): Promise<number | undefined>;
}

function readNames(type: ObjectType, names: readonly string[]): string[] {
  if (names.length === 0) throw new UsageError(`The name of the ${type} is missing`);
  return [...new Set(names.map((name) => checkName(type, name)))];
}

const TITLES: Record<ObjectType, string> = { queue: 'Queue', channel: 'Channel', listener: 'Listener' };

/** Checks all objects before the first one is changed. */
async function describeAll<R extends Row>({ qm }: Context, change: ObjectChange<R>, names: string[]): Promise<R[]> {
  const rows = await change.describe(qm, names);
  for (const row of rows) {
    if (row.deleted) throw notFound(TITLES[change.type], row.name);
    // Its details could not all be read: let the queue manager decide.
    if (!change.applies(row) && !(row.error && row.type === undefined)) {
      throw failure(`Cannot ${change.verb} ${row.name}: this does not apply to a ${row.type ?? 'unknown'} ${change.type}. Nothing was changed`);
    }
  }
  return rows;
}

interface Result {
  name: string;
  result: string;
  deleted?: number;
  error?: MqError;
}

async function changeObjects<R extends Row>(context: Context, values: Values, change: ObjectChange<R>, names: string[]): Promise<void> {
  const rows = await describeAll(context, change, names);
  const notes = change.notes?.(rows, context.qm) ?? [];
  if (!(await agree(context, values, { what: `${change.verb} ${change.type}(s) ${names.join(', ')}`, notes, json: { [`${change.type}s`]: names }, asks: change.asks }))) return;

  const results: Result[] = [];
  const problems: CommandError[] = [];
  for (const row of rows) {
    const [last] = problems.slice(-1);
    if (last && isLost(last)) {
      results.push({ name: row.name, result: 'not tried' });
      continue;
    }
    try {
      await context.pause();
      const deleted = await change.act(context, row);
      results.push({ name: row.name, result: change.done, ...(deleted === undefined ? {} : { deleted }) });
    } catch (e) {
      const problem = toCommandError(e);
      problems.push(problem);
      results.push({ name: row.name, result: 'failed', error: problem.error });
    }
  }
  const all = async function* () {
    yield results;
  };
  const columns = [
    { title: 'Name', value: (r: Result) => r.name },
    { title: 'Result', value: (r: Result) => r.result },
  ];
  const counted = { title: 'Deleted', value: (r: Result) => r.deleted, right: true };
  await context.out.list(results.some((r) => r.deleted !== undefined) ? [...columns, counted] : columns, all());
  const [first, ...others] = problems;
  for (const other of others) await context.out.warn(other.describe());
  if (first) throw first;
}

const ACCESS = ['allowed', 'inhibited'] as const;

const setQueues: Command = {
  summary: 'Allows or inhibits get and put',
  names: '<queue>…',
  options: { get: { value: 'status', help: 'allowed or inhibited' }, put: { value: 'status', help: 'allowed or inhibited' }, ...dryRunOption },
  prepare(values, names) {
    const queues = readNames('queue', names);
    const changes = (['get', 'put'] as const).flatMap((type) => {
      const status = values.choice(type, ACCESS);
      return status === undefined ? [] : [{ type, inhibited: status === 'inhibited' }];
    });
    if (changes.length === 0) throw new UsageError('Give --get, --put or both');
    const text = changes.map((c) => `${c.type} ${c.inhibited ? 'inhibited' : 'allowed'}`).join(', ');
    return (context) =>
      changeObjects<QueueRow>(
        context,
        values,
        {
          type: 'queue',
          verb: `set ${text} for`,
          done: text,
          asks: false,
          describe: (qm, all) => qm.describeQueues(all),
          applies: (q) => changes.every((c) => canChangeQueue(q, c.type)),
          async act({ qm }, { name }) {
            for (const change of changes) await qm.changeQueue(name, change);
            return undefined;
          },
        },
        queues,
      );
  },
};

const SYSTEM_QUEUE = 'IBM MQ uses the SYSTEM queues itself, and emptying one can break the queue manager';

const emptyQueues: Command = {
  summary: 'Removes all messages',
  names: '<queue>…',
  options: {
    truncate: { help: 'All at once; only for local queues that no program has open' },
    system: { help: 'Allow SYSTEM.* queues', typedOnly: true },
    ...askOptions,
  },
  asks: () => true,
  prepare(values, names) {
    const queues = readNames('queue', names);
    const truncate = values.is('truncate');
    const system = values.is('system');
    const refused = system ? undefined : queues.find(isSystemObjectName);
    if (refused !== undefined) throw new UsageError(`${SYSTEM_QUEUE}. If ${refused} is right, add --system`);
    return (context) =>
      changeObjects<QueueRow>(
        context,
        values,
        {
          type: 'queue',
          verb: truncate ? 'empty (truncate)' : 'empty',
          done: 'emptied',
          asks: true,
          describe: (qm, all) => qm.describeQueues(all),
          applies: (q) => (truncate ? canChangeQueue(q, 'truncate') : canEmptyQueue(q)),
          notes(rows) {
            const target = rows.find((q) => q.type === 'alias' && isSystemObjectName(q.baseQueue ?? ''));
            if (target && !system) throw failure(`${target.name} is an alias of ${target.baseQueue ?? ''}. ${SYSTEM_QUEUE}. If this is right, add --system. Nothing was changed`);
            return rows.map((q) => `${q.name}: ${q.type === 'alias' ? `alias, deletes the messages of ${q.baseQueue ?? 'its target'}` : `${q.depth ?? '?'} message(s)`}`);
          },
          async act({ qm, pause }, { name }) {
            if (truncate) {
              await qm.changeQueue(name, { type: 'truncate' });
              return undefined;
            }
            return counting('Deleted', async (add) => {
              for (let empty = false; !empty; ) {
                await pause();
                const step = await doSome('Deleted', qm.emptyQueue(name), add);
                add(step.deleted);
                empty = step.empty;
              }
            });
          },
        },
        queues,
      );
  },
};

const DONE = { start: 'start requested', stop: 'stop requested', reset: 'reset', resolve: 'resolved' } as const;

function channelCommand(type: ChannelChange['type'], own: Pick<Command, 'summary' | 'options'>, read: (values: Values) => ChannelChange, note?: string): Command {
  const asks = type !== 'start';
  return {
    ...own,
    names: '<channel>…',
    options: { ...own.options, ...(asks ? askOptions : dryRunOption) },
    asks: () => asks,
    prepare(values, names) {
      const channels = readNames('channel', names);
      const change = read(values);
      return (context) =>
        changeObjects<ChannelRow>(
          context,
          values,
          {
            type: 'channel',
            verb: type,
            done: DONE[type],
            asks,
            describe: (qm, all) => qm.describeChannels(all),
            applies: (c) => canChangeChannel(c, type),
            notes: (rows, qm) => [
              ...(note === undefined ? [] : [note]),
              ...(type === 'stop' && rows.some((c) => c.name === qm.info.channel) ? [`mqx is connected through ${qm.info.channel ?? ''}: stopping it ends this connection, and mqx cannot start it again.`] : []),
            ],
            async act({ qm }, { name }) {
              await qm.changeChannel(name, change);
              return undefined;
            },
          },
          channels,
        );
    },
  };
}

function listenerCommand(type: ListenerChange['type'], summary: string): Command {
  const asks = type === 'stop';
  return {
    summary,
    names: '<listener>…',
    options: asks ? askOptions : dryRunOption,
    asks: () => asks,
    prepare(values, names) {
      const listeners = readNames('listener', names);
      return (context) =>
        changeObjects<ListenerRow>(
          context,
          values,
          {
            type: 'listener',
            verb: type,
            done: DONE[type],
            asks,
            describe: (qm, all) => qm.describeListeners(all),
            applies: canChangeListener,
            notes: () => (asks ? ['Programs already connected stay connected, but nobody can connect through a stopped listener, including mqx.'] : []),
            async act({ qm }, { name }) {
              await qm.changeListener(name, { type });
              return undefined;
            },
          },
          listeners,
        );
    },
  };
}

export const objectChangeCommands = {
  'queues set': setQueues,
  'queues empty': emptyQueues,
  'channels start': channelCommand('start', { summary: 'Starts channels', options: {} }, () => ({ type: 'start' })),
  'channels stop': channelCommand(
    'stop',
    {
      summary: 'Stops channels',
      options: {
        mode: { value: 'mode', help: 'quiesce waits for the current batch, force ends it, terminate also ends the process or thread (quiesce)' },
        inactive: { help: 'The channel can start again by itself, instead of staying stopped' },
      },
    },
    (values) => ({ type: 'stop', mode: values.choice('mode', ['quiesce', 'force', 'terminate'] as const) ?? 'quiesce', inactive: values.is('inactive') }),
  ),
  'channels reset': channelCommand(
    'reset',
    { summary: 'Sets the message sequence number', options: { sequence: { value: 'number', help: 'Number of the next message (1)' } } },
    (values) => ({ type: 'reset', sequenceNumber: values.number('sequence', 1, MAX_SEQUENCE_NUMBER) ?? 1 }),
    'Both ends of the channel must agree on the number of the next message.',
  ),
  'channels resolve': channelCommand(
    'resolve',
    { summary: 'Decides about messages in doubt', options: { action: { value: 'action', help: 'commit (they arrived: remove them) or backout (send them again); required' } } },
    (values) => {
      const action = values.choice('action', ['commit', 'backout'] as const);
      if (!action) throw new UsageError('--action is missing: commit or backout');
      return { type: 'resolve', action };
    },
    'A wrong choice loses or duplicates messages: check first whether the other end received them.',
  ),
  'listeners start': listenerCommand('start', 'Starts listeners'),
  'listeners stop': listenerCommand('stop', 'Stops listeners'),
} satisfies Record<string, Command>;
