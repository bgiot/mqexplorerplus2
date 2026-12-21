/** Object filter chosen when opening a queue manager (CON-012, CON-013). */
export type ObjectNameFilter =
  | { kind: 'prefix'; prefix: string }
  | { kind: 'static'; names: readonly string[] };

export const NO_FILTER: ObjectNameFilter = { kind: 'prefix', prefix: '' };

/** Temporary dynamic queues are always hidden (CON-012). */
export function isTemporaryDynamicName(name: string): boolean {
  return name.startsWith('AMQ.');
}

/** `SYSTEM.*` objects count as system objects (v1 WSObjectNameFilter). */
export function isSystemObjectName(name: string): boolean {
  return name.startsWith('SYSTEM.');
}

/** Generic name sent in the PCF name inquiry: `prefix*`, or `*` without prefix. */
export function pcfNamePattern(filter: ObjectNameFilter): string {
  return filter.kind === 'prefix' && filter.prefix !== '' ? `${filter.prefix}*` : '*';
}

/** CON-012 / CON-013, applied to names already trimmed (MQO-010). Case-sensitive prefix match. */
export function matchesFilter(filter: ObjectNameFilter, name: string): boolean {
  if (isTemporaryDynamicName(name)) return false;
  if (filter.kind === 'static') return filter.names.includes(name);
  return name.startsWith(filter.prefix);
}

/** Filters, de-duplicates and sorts names (case-sensitive ordinal order). */
export function applyFilter(filter: ObjectNameFilter, names: Iterable<string>): string[] {
  const kept = new Set<string>();
  for (const name of names) if (matchesFilter(filter, name)) kept.add(name);
  return [...kept].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** 32-bit FNV-1a, as hex: stable across runs and platforms. */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** CON-014 filter part: the prefix, `*` for none, or `#<hash of sorted names>`. */
export function filterId(filter: ObjectNameFilter): string {
  if (filter.kind === 'static') return `#${fnv1a([...filter.names].sort().join('\n'))}`;
  return filter.prefix === '' ? '*' : filter.prefix;
}

/** CON-015 document title. */
export function documentTitle(queueManagerName: string, filter: ObjectNameFilter): string {
  if (filter.kind === 'static') return `${queueManagerName}(#)`;
  return filter.prefix === '' ? queueManagerName : `${queueManagerName} (${filter.prefix}*)`;
}
