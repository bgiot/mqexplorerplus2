/** Recent connections (CON-030, CON-031). Pure list handling; never holds a password (CON-034). */
import { addressText, filterId, type ConnectionParams, type ObjectNameFilter } from '@mqx/mq-core';
import type { ConnectRequest, RecentConnection } from './types.ts';

export type RemoteRecent = Extract<RecentConnection, { kind: 'remoteManager' | 'remoteQueue' }>;
export const isRemote = (r: RecentConnection): r is RemoteRecent => r.kind === 'remoteManager' || r.kind === 'remoteQueue';

/** Only what is set, so files stay small and comparisons simple. */
function defined<T extends object>(values: T): T {
  return Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined && v !== '' && v !== false)) as T;
}

/** The remote part of a connection. Fields are copied one by one, so a password can never end up in the file. */
function remotePart(from: Extract<ConnectionParams, { kind: 'remote' }> | RemoteRecent) {
  const { userId, reconnect, tls } = from;
  const options = defined({
    userId,
    reconnect,
    tls: tls && {
      cipherSpec: tls.cipherSpec,
      keyRepository: tls.keyRepository,
      ...defined({ certificateLabel: tls.certificateLabel, peerName: tls.peerName, fips: tls.fips }),
    },
  });
  if (from.ccdtUrl !== undefined) return { ...options, ccdtUrl: from.ccdtUrl };
  const { host, port, channel, securityExit } = from;
  return { ...options, host, port, channel, ...(securityExit ? { securityExit: { name: securityExit.name, ...defined({ data: securityExit.data }) } } : {}) };
}

/** `queue` makes it an entry for that queue instead of the queue manager. */
export function toRecent(request: Pick<ConnectRequest, 'params' | 'filter'>, id: string, now: Date, queue?: string): RecentConnection {
  const { params, filter } = request;
  const common = {
    id,
    queueManager: params.queueManager,
    filter: filter.kind === 'prefix' ? { prefix: filter.prefix } : { queues: [...filter.names] },
    lastUsed: now.toISOString(),
  };
  if (params.kind === 'local') return { ...common, ...(queue === undefined ? { kind: 'localManager' } : { kind: 'localQueue', queue }) };
  return { ...common, ...(queue === undefined ? { kind: 'remoteManager' } : { kind: 'remoteQueue', queue }), ...remotePart(params) };
}

export function recentFilter(r: RecentConnection): ObjectNameFilter {
  return 'queues' in r.filter ? { kind: 'static', names: r.filter.queues } : { kind: 'prefix', prefix: r.filter.prefix };
}

/** Connection of a recent entry, without a password. */
export function recentParams(r: RecentConnection): ConnectionParams {
  if (!isRemote(r)) return { kind: 'local', queueManager: r.queueManager };
  return { kind: 'remote', queueManager: r.queueManager, ...remotePart(r) };
}

export const recentQueue = (r: RecentConnection): string | undefined => ('queue' in r ? r.queue : undefined);

/** Passwords are saved per queue manager, address and user: opening a queue uses the same ones. */
export function secretKey(params: ConnectionParams): string | undefined {
  if (params.kind === 'local') return undefined;
  const address = params.ccdtUrl === undefined ? [params.host, params.port, params.channel] : [params.ccdtUrl];
  return JSON.stringify([params.queueManager, ...address, params.userId ?? '']);
}

const identity = (r: RecentConnection): string =>
  JSON.stringify([r.kind, recentQueue(r) ?? '', r.queueManager, filterId(recentFilter(r)), secretKey(recentParams(r)) ?? '']);

/** Most recent first, without duplicates, at most `max` entries. */
export function addRecent(list: readonly RecentConnection[], entry: RecentConnection, max: number): RecentConnection[] {
  const key = identity(entry);
  return [entry, ...list.filter((r) => identity(r) !== key)].slice(0, max);
}

/** Texts for the list on the Start page and the menu. */
export function describeRecent(r: RecentConnection): { title: string; detail: string } {
  const suffix = 'queues' in r.filter ? ` (${r.filter.queues.length} queues)` : r.filter.prefix ? ` (${r.filter.prefix}*)` : '';
  const queue = recentQueue(r);
  const title = (queue === undefined ? '' : `${queue}@`) + (r.queueManager || 'Default queue manager') + suffix;
  if (!isRemote(r)) return { title, detail: 'Local' };
  return { title, detail: `${r.userId ? `${r.userId}@` : ''}${addressText(r)}${r.tls ? ' · TLS' : ''}` };
}
