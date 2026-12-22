/** Recent connections (CON-030, CON-031). Pure list handling; never holds a password (CON-034). */
import { filterId, type ConnectionParams, type ObjectNameFilter } from '@mqx/mq-core';
import type { ConnectRequest, RecentConnection } from './types.ts';

export function toRecent(request: ConnectRequest, id: string, now: Date): RecentConnection {
  const { params, filter } = request;
  const common = {
    id,
    queueManager: params.queueManager,
    filter: filter.kind === 'prefix' ? { prefix: filter.prefix } : { queues: [...filter.names] },
    lastUsed: now.toISOString(),
  };
  if (params.kind === 'local') return { ...common, kind: 'localManager' };
  // Fields are copied one by one, so the password can never end up in the file.
  return {
    ...common,
    kind: 'remoteManager',
    host: params.host,
    port: params.port,
    channel: params.channel,
    ...(params.userId ? { userId: params.userId } : {}),
  };
}

export function recentFilter(r: RecentConnection): ObjectNameFilter {
  return 'queues' in r.filter ? { kind: 'static', names: r.filter.queues } : { kind: 'prefix', prefix: r.filter.prefix };
}

/** Connection of a recent entry, without a password. */
export function recentParams(r: RecentConnection): ConnectionParams {
  if (r.kind === 'localManager') return { kind: 'local', queueManager: r.queueManager };
  return {
    kind: 'remote',
    queueManager: r.queueManager,
    host: r.host,
    port: r.port,
    channel: r.channel,
    ...(r.userId ? { userId: r.userId } : {}),
  };
}

function identity(r: RecentConnection): string {
  const remote = r.kind === 'remoteManager' ? [r.host, r.port, r.channel, r.userId ?? ''] : [];
  return JSON.stringify([r.kind, r.queueManager, filterId(recentFilter(r)), ...remote]);
}

/** Most recent first, without duplicates, at most `max` entries. */
export function addRecent(list: readonly RecentConnection[], entry: RecentConnection, max: number): RecentConnection[] {
  const key = identity(entry);
  return [entry, ...list.filter((r) => identity(r) !== key)].slice(0, max);
}

/** Texts for the Welcome list and the menu. */
export function describeRecent(r: RecentConnection): { title: string; detail: string } {
  const suffix = 'queues' in r.filter ? ` (${r.filter.queues.length} queues)` : r.filter.prefix ? ` (${r.filter.prefix}*)` : '';
  const title = (r.queueManager || 'Default queue manager') + suffix;
  if (r.kind === 'localManager') return { title, detail: 'Local' };
  return { title, detail: `${r.userId ? `${r.userId}@` : ''}${r.host}:${r.port}/${r.channel}` };
}
