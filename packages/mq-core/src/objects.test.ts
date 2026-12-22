import { describe, expect, it } from 'vitest';
import {
  includeSystemByDefault,
  isDepthOverThreshold,
  matchesChannel,
  matchesListener,
  matchesQueue,
  parseDepthThreshold,
  sortRows,
  type ChannelCriteria,
  type QueueCriteria,
  type QueueRow,
} from './index.ts';

const anyQueue: QueueCriteria = { nameContains: '', includeSystem: false, type: 'any', get: 'any', put: 'any', withMessagesOnly: false };
const anyChannel: ChannelCriteria = { nameContains: '', includeSystem: false, type: 'any', status: 'any', inDoubtOnly: false };

describe('depth threshold (EXP-030)', () => {
  it.each(['80%', '0%', '100%', '0', '5000'])('accepts %s', (t) => expect(parseDepthThreshold(t)).toBeDefined());
  it.each(['', '101%', '-1', '8.5%', 'abc', '80 %'])('rejects "%s"', (t) => expect(parseDepthThreshold(t)).toBeUndefined());

  it('flags only depths strictly over the threshold', () => {
    const pct = { kind: 'percent', value: 80 } as const;
    expect(isDepthOverThreshold({ depth: 80, maxDepth: 100 }, pct)).toBe(false);
    expect(isDepthOverThreshold({ depth: 81, maxDepth: 100 }, pct)).toBe(true);
    expect(isDepthOverThreshold({ depth: 81 }, pct)).toBe(false);
    expect(isDepthOverThreshold({ depth: 11, maxDepth: 100 }, { kind: 'absolute', value: 10 })).toBe(true);
    expect(isDepthOverThreshold({ maxDepth: 100 }, pct)).toBe(false);
  });

  it('is disabled by 0 and 0%', () => {
    expect(parseDepthThreshold('0%')).toEqual({ kind: 'percent', value: 0 });
    expect(isDepthOverThreshold({ depth: 100, maxDepth: 100 }, { kind: 'percent', value: 0 })).toBe(false);
    expect(isDepthOverThreshold({ depth: 100, maxDepth: 100 }, { kind: 'absolute', value: 0 })).toBe(false);
  });
});

describe('queue filters (EXP-020)', () => {
  const row: QueueRow = { name: 'APP.Orders', type: 'local', depth: 3, getInhibited: true, putInhibited: false };

  it('combines criteria with AND', () => {
    expect(matchesQueue(row, { ...anyQueue, nameContains: 'orders', type: 'local', get: 'inhibited', put: 'allowed', withMessagesOnly: true })).toBe(true);
    expect(matchesQueue(row, { ...anyQueue, nameContains: 'orders', type: 'alias' })).toBe(false);
    expect(matchesQueue(row, { ...anyQueue, get: 'allowed' })).toBe(false);
    expect(matchesQueue({ ...row, depth: 0 }, { ...anyQueue, withMessagesOnly: true })).toBe(false);
  });

  it('keeps rows whose get/put status is unknown (EXP-021)', () => {
    expect(matchesQueue({ name: 'R' }, { ...anyQueue, get: 'inhibited', put: 'allowed' })).toBe(true);
  });

  it('hides system objects unless asked (EXP-007)', () => {
    expect(matchesQueue({ name: 'SYSTEM.X' }, anyQueue)).toBe(false);
    expect(matchesQueue({ name: 'SYSTEM.X' }, { ...anyQueue, includeSystem: true })).toBe(true);
    expect(includeSystemByDefault({ kind: 'prefix', prefix: '' })).toBe(false);
    expect(includeSystemByDefault({ kind: 'prefix', prefix: 'SYSTEM.ADMIN' })).toBe(true);
    expect(includeSystemByDefault({ kind: 'static', names: ['SYSTEM.X'] })).toBe(true);
  });
});

describe('channel and listener filters', () => {
  it('filters channels by type, status and in-doubt (EXP-040)', () => {
    const row = { name: 'TO.QM2', type: 'sender', status: 'running', inDoubt: false } as const;
    expect(matchesChannel(row, { ...anyChannel, type: 'sender', status: 'running' })).toBe(true);
    expect(matchesChannel(row, { ...anyChannel, inDoubtOnly: true })).toBe(false);
  });
  it('filters listeners by status (EXP-050)', () => {
    expect(matchesListener({ name: 'L1', status: 'stopped' }, { nameContains: '', includeSystem: false, status: 'running' })).toBe(false);
  });
});

describe('sortRows (EXP-001)', () => {
  const rows: QueueRow[] = [{ name: 'B', depth: 10 }, { name: 'C' }, { name: 'A', depth: 9 }, { name: 'D', depth: 10 }];
  it('sorts numbers as numbers, unknown last in both directions, ties by name', () => {
    expect(sortRows(rows, (r) => r.depth, 'asc', (r) => r.name).map((r) => r.name)).toEqual(['A', 'B', 'D', 'C']);
    expect(sortRows(rows, (r) => r.depth, 'desc', (r) => r.name).map((r) => r.name)).toEqual(['B', 'D', 'A', 'C']);
  });
});
