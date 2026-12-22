/** Client-side filters and sorting of the explorer lists (EXP-001, EXP-007, EXP-020, EXP-040, EXP-050). */
import { isSystemObjectName, type ObjectNameFilter } from './filter.ts';
import type { ChannelRow, ChannelStatus, ChannelType, ListenerRow, ListenerStatus, QueueRow, QueueType } from './objects.ts';

interface CommonCriteria {
  nameContains: string;
  includeSystem: boolean;
}

export type InhibitCriterion = 'any' | 'allowed' | 'inhibited';

export interface QueueCriteria extends CommonCriteria {
  type: QueueType | 'any';
  get: InhibitCriterion;
  put: InhibitCriterion;
  withMessagesOnly: boolean;
}

export interface ChannelCriteria extends CommonCriteria {
  type: ChannelType | 'any';
  status: ChannelStatus | 'any';
  inDoubtOnly: boolean;
}

export interface ListenerCriteria extends CommonCriteria {
  status: ListenerStatus | 'any';
}

/**
 * System objects are hidden by default (EXP-007), except when the document was opened to look at them:
 * a static list, or a prefix that itself starts with `SYSTEM.`.
 */
export function includeSystemByDefault(filter: ObjectNameFilter): boolean {
  return filter.kind === 'static' || isSystemObjectName(filter.prefix);
}

function matchesCommon(row: { name: string }, c: CommonCriteria): boolean {
  if (!c.includeSystem && isSystemObjectName(row.name)) return false;
  return row.name.toLowerCase().includes(c.nameContains.trim().toLowerCase());
}

/** EXP-021: an unknown status is never excluded. */
function matchesInhibit(inhibited: boolean | undefined, c: InhibitCriterion): boolean {
  return c === 'any' || inhibited === undefined || inhibited === (c === 'inhibited');
}

export function matchesQueue(row: QueueRow, c: QueueCriteria): boolean {
  return (
    matchesCommon(row, c) &&
    (c.type === 'any' || row.type === c.type) &&
    matchesInhibit(row.getInhibited, c.get) &&
    matchesInhibit(row.putInhibited, c.put) &&
    (!c.withMessagesOnly || (row.depth ?? 0) > 0)
  );
}

export function matchesChannel(row: ChannelRow, c: ChannelCriteria): boolean {
  return (
    matchesCommon(row, c) &&
    (c.type === 'any' || row.type === c.type) &&
    (c.status === 'any' || row.status === c.status) &&
    (!c.inDoubtOnly || row.inDoubt === true)
  );
}

export function matchesListener(row: ListenerRow, c: ListenerCriteria): boolean {
  return matchesCommon(row, c) && (c.status === 'any' || row.status === c.status);
}

export type SortValue = string | number | boolean | undefined;

/** Sort by one column; rows without a value always come last, ties are ordered by `tie` (a unique value). */
export function sortRows<R>(
  rows: readonly R[],
  value: (row: R) => SortValue,
  direction: 'asc' | 'desc',
  tie: (row: R) => string | number,
): R[] {
  const sign = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x !== y) {
      if (x === undefined) return 1;
      if (y === undefined) return -1;
      return x < y ? -sign : sign;
    }
    const s = tie(a);
    const t = tie(b);
    return s < t ? -1 : s > t ? 1 : 0;
  });
}
