/** Commands about the queue manager, queues, channels and listeners (spec 04). */
import {
  includeSystemByDefault,
  isDepthOverThreshold,
  isSystemObjectName,
  matchesChannel,
  matchesListener,
  matchesQueue,
  parseDepthThreshold,
  type ChannelRow,
  type ChannelStatus,
  type ChannelType,
  type ListenerRow,
  type ListenerStatus,
  type MqError,
  type ObjectNameFilter,
  type QueueManagerConnection,
  type QueueRow,
  type QueueType,
} from '@mqx/mq-core';
import { CommandError, notFound, UsageError } from '../errors.ts';
import type { Options, Values } from '../options.ts';
import type { Column } from '../output.ts';
import { checkName, exactNames, type Command, type Context, type ObjectType } from './command.ts';

/** Details are read in parts, so that Ctrl+C works in between. */
const BATCH = 100;

type Row = { name: string; deleted?: boolean; error?: MqError };

interface Kind<R extends Row> {
  type: ObjectType;
  columns: Column<R>[];
  list(qm: QueueManagerConnection, filter: ObjectNameFilter): Promise<string[]>;
  describe(qm: QueueManagerConnection, names: string[]): Promise<R[]>;
  options: Options;
  /** Reads the options of this kind, and returns which rows to show. */
  filter(values: Values, common: { nameContains: string; includeSystem: boolean }): (row: R) => boolean;
}

/** All words of a union type; one that is missing does not compile. */
const words = <T extends string>(all: Record<T, true>): T[] => Object.keys(all) as T[];

const QUEUE_TYPES = words<QueueType>({ local: true, transmission: true, alias: true, remote: true, model: true, unknown: true });
const CHANNEL_TYPES = words<ChannelType>({
  amqp: true, 'client-connection': true, 'server-connection': true, sender: true, receiver: true, server: true, requester: true, 'cluster-sender': true, 'cluster-receiver': true, mqtt: true, unknown: true,
});
const CHANNEL_STATUSES = words<ChannelStatus>({
  inactive: true, binding: true, starting: true, running: true, stopping: true, retrying: true, stopped: true, requesting: true, paused: true, disconnected: true, initializing: true, switching: true, unknown: true,
});
const LISTENER_STATUSES = words<ListenerStatus>({ starting: true, running: true, stopping: true, stopped: true, retrying: true, unknown: true });
const ACCESS = ['allowed', 'inhibited'] as const;

const access = (inhibited: boolean | undefined): string | undefined => (inhibited === undefined ? undefined : inhibited ? 'inhibited' : 'allowed');

const queues: Kind<QueueRow> = {
  type: 'queue',
  columns: [
    { title: 'Name', value: (q) => q.name },
    { title: 'Type', value: (q) => q.type },
    { title: 'Depth', value: (q) => q.depth, right: true },
    { title: 'Max', value: (q) => q.maxDepth, right: true },
    { title: 'Get', value: (q) => access(q.getInhibited) },
    { title: 'Put', value: (q) => access(q.putInhibited) },
    { title: 'Readers', value: (q) => q.openInput, right: true },
    { title: 'Writers', value: (q) => q.openOutput, right: true },
    { title: 'Uncommitted', value: (q) => (q.uncommitted === 'unknown' ? '?' : q.uncommitted), right: true },
    { title: 'Target', value: (q) => q.baseQueue ?? (q.remoteQueue === undefined && q.remoteQueueManager === undefined ? undefined : `${q.remoteQueue ?? ''}@${q.remoteQueueManager ?? ''}`) },
  ],
  list: (qm, filter) => qm.listQueueNames(filter),
  describe: (qm, names) => qm.describeQueues(names),
  options: {
    type: { value: 'type', help: `Only this type: ${QUEUE_TYPES.join(', ')}` },
    get: { value: 'status', help: 'Only where get is allowed or inhibited' },
    put: { value: 'status', help: 'Only where put is allowed or inhibited' },
    'with-messages': { help: 'Only queues that have messages' },
    over: { value: 'depth', help: 'Only queues with more messages than this number, or this percentage of their maximum, such as 80%' },
  },
  filter(values, common) {
    const over = values.text('over');
    const threshold = over === undefined ? undefined : parseDepthThreshold(over);
    if (over !== undefined && !threshold) throw new UsageError('--over must be a number, or a percentage from 0% to 100%');
    const criteria = {
      ...common,
      type: values.choice('type', QUEUE_TYPES) ?? ('any' as const),
      get: values.choice('get', ACCESS) ?? ('any' as const),
      put: values.choice('put', ACCESS) ?? ('any' as const),
      withMessagesOnly: values.is('with-messages') || threshold?.value === 0,
    };
    return (row) => matchesQueue(row, criteria) && (!threshold || threshold.value === 0 || isDepthOverThreshold(row, threshold));
  },
};

const channels: Kind<ChannelRow> = {
  type: 'channel',
  columns: [
    { title: 'Name', value: (c) => c.name },
    { title: 'Type', value: (c) => c.type },
    { title: 'Status', value: (c) => c.status },
    { title: 'In doubt', value: (c) => (c.inDoubt ? 'yes' : undefined) },
    { title: 'Messages', value: (c) => c.messages, right: true },
    { title: 'Last message', value: (c) => c.lastMessage },
    { title: 'Connection', value: (c) => c.connectionName },
    { title: 'Transmission queue', value: (c) => c.transmissionQueue },
  ],
  list: (qm, filter) => qm.listChannelNames(filter),
  describe: (qm, names) => qm.describeChannels(names),
  options: {
    type: { value: 'type', help: `Only this type: ${CHANNEL_TYPES.join(', ')}` },
    status: { value: 'status', help: `Only with this status: ${CHANNEL_STATUSES.join(', ')}` },
    'in-doubt': { help: 'Only channels that are in doubt' },
  },
  filter(values, common) {
    const criteria = {
      ...common,
      type: values.choice('type', CHANNEL_TYPES) ?? ('any' as const),
      status: values.choice('status', CHANNEL_STATUSES) ?? ('any' as const),
      inDoubtOnly: values.is('in-doubt'),
    };
    return (row) => matchesChannel(row, criteria);
  },
};

const listeners: Kind<ListenerRow> = {
  type: 'listener',
  columns: [
    { title: 'Name', value: (l) => l.name },
    { title: 'Protocol', value: (l) => l.protocol },
    { title: 'IP address', value: (l) => l.ip },
    { title: 'Port', value: (l) => l.port, right: true },
    { title: 'Status', value: (l) => l.status },
  ],
  list: (qm, filter) => qm.listListenerNames(filter),
  describe: (qm, names) => qm.describeListeners(names),
  options: { status: { value: 'status', help: `Only with this status: ${LISTENER_STATUSES.join(', ')}` } },
  filter(values, common) {
    const criteria = { ...common, status: values.choice('status', LISTENER_STATUSES) ?? ('any' as const) };
    return (row) => matchesListener(row, criteria);
  },
};

async function* describeInParts<R extends Row>(kind: Kind<R>, { qm, pause }: Context, names: readonly string[], keep: (rows: R[]) => R[]): AsyncIterable<R[]> {
  for (let at = 0; at < names.length; at += BATCH) {
    await pause();
    yield keep(await kind.describe(qm, names.slice(at, at + BATCH)));
  }
}

function listCommand<R extends Row>(kind: Kind<R>): Command {
  return {
    summary: `Lists ${kind.type}s with their details`,
    options: {
      prefix: { value: 'text', help: `Only ${kind.type}s whose name starts with this` },
      contains: { value: 'text', help: 'Only names that contain this, in capitals or not' },
      system: { help: 'SYSTEM.* objects too' },
      ...kind.options,
    },
    prepare(values, names) {
      exactNames(names);
      const filter: ObjectNameFilter = { kind: 'prefix', prefix: values.text('prefix') ?? '' };
      const nameContains = values.text('contains') ?? '';
      const includeSystem = values.is('system') || includeSystemByDefault(filter);
      const matches = kind.filter(values, { nameContains, includeSystem });
      return async (context) => {
        const found = (await kind.list(context.qm, filter)).filter(
          (name) => (includeSystem || !isSystemObjectName(name)) && name.toLowerCase().includes(nameContains.trim().toLowerCase()),
        );
        const problems: MqError[] = [];
        // An object that was deleted since the names were read is just not there.
        const keep = (rows: R[]) => rows.filter((row) => !row.deleted && matches(row));
        const parts = describeInParts(kind, context, found, (rows) => {
          const kept = keep(rows);
          for (const { error } of kept) if (error) problems.push(error);
          return kept;
        });
        await context.out.list(kind.columns, parts);
        for (const error of problems) await context.out.warn(new CommandError(error).describe()); // CLI-023
      };
    },
  };
}

function showCommand<R extends Row>(kind: Kind<R>): Command {
  return {
    summary: `Shows the ${kind.type}s with these names`,
    names: `<${kind.type}>…`,
    options: {},
    prepare(_values, typed) {
      if (typed.length === 0) throw new UsageError(`The name of the ${kind.type} is missing`);
      const names = typed.map((name) => checkName(kind.type, name));
      return async (context) => {
        const problems: CommandError[] = [];
        const parts = describeInParts(kind, context, names, (rows) => {
          for (const row of rows) {
            if (row.deleted) problems.push(notFound(kind.type === 'queue' ? 'Queue' : kind.type === 'channel' ? 'Channel' : 'Listener', row.name));
            else if (row.error) problems.push(new CommandError(row.error));
          }
          return rows.filter((row) => !row.deleted);
        });
        await context.out.list(kind.columns, parts);
        const [first, ...others] = problems;
        for (const other of others) await context.out.warn(other.describe());
        if (first) throw first;
      };
    },
  };
}

/** MQPL_* */
const PLATFORMS: Readonly<Record<number, string>> = { 1: 'z/OS', 3: 'Unix', 4: 'IBM i', 11: 'Windows', 28: 'Appliance' };

export const objectCommands = {
  'qm show': {
    summary: 'Shows the queue manager; also a test of the connection',
    options: {},
    prepare(_values, names) {
      exactNames(names);
      return async ({ qm: { info }, out }) => {
        const { name, commandInputQueue, connectionInfo } = info;
        const platform = PLATFORMS[info.platform] ?? String(info.platform);
        await out.object({ name, platform, commandQueue: commandInputQueue, connection: connectionInfo }, () =>
          [`Name:           ${name}`, `Platform:       ${platform}`, `Command queue:  ${commandInputQueue}`, `Connection:     ${connectionInfo}`].join('\n'),
        );
      };
    },
  },
  'queues list': listCommand(queues),
  'queues show': showCommand(queues),
  'channels list': listCommand(channels),
  'channels show': showCommand(channels),
  'listeners list': listCommand(listeners),
  'listeners show': showCommand(listeners),
} satisfies Record<string, Command>;
