import { describe, expect, it } from 'vitest';
import type { QueueRow } from '@mqx/mq-core';
import type { ObjectRows, ObjectKind, Result } from '../shared/types.ts';
import { BATCH_SIZE, ObjectList, type ObjectListSource } from './object-list.ts';

const ok = <T>(value: T): Result<T> => ({ ok: true, value });

function source(names: string[], describeRow: (name: string) => QueueRow) {
  const batches: string[][] = [];
  const s: ObjectListSource & { names: string[]; fail?: boolean } = {
    names,
    listObjects: () => Promise.resolve(ok(s.names)),
    describeObjects: <K extends ObjectKind>(_id: string, _kind: K, batch: string[]) => {
      batches.push(batch);
      if (s.fail) return Promise.resolve({ ok: false, error: { message: 'Connection lost', details: {} } } as Result<ObjectRows[K][]>);
      return Promise.resolve(ok(batch.map(describeRow) as ObjectRows[K][]));
    },
  };
  return { s, batches };
}

describe('ObjectList', () => {
  it('shows names first, then fills details in batches', async () => {
    const names = Array.from({ length: BATCH_SIZE + 5 }, (_, i) => `Q${String(i).padStart(3, '0')}`);
    const { s, batches } = source(names, (name) => ({ name, depth: 1 }));
    const list = new ObjectList(s, 'c', 'queues');
    const seen: [number, number][] = [];
    list.subscribe(() => seen.push([list.getState().rows.length, list.getState().rows.filter((r) => r.depth === 1).length]));
    await list.reload();
    expect(batches.map((b) => b.length)).toEqual([BATCH_SIZE, 5]);
    expect(seen).toContainEqual([55, 0]);
    expect(seen).toContainEqual([55, 50]);
    expect(seen.at(-1)).toEqual([55, 55]);
    expect(list.busy).toBe(false);
    expect(list.getState().updatedAt).toBeInstanceOf(Date);
  });

  it('refreshes only the given rows and marks deleted ones, keeping their values', async () => {
    const { s, batches } = source(['A', 'B'], (name) => ({ name, depth: 1 }));
    const list = new ObjectList(s, 'c', 'queues');
    await list.reload();
    s.describeObjects = <K extends ObjectKind>(_id: string, _k: K, batch: string[]) => {
      batches.push(batch);
      return Promise.resolve(ok(batch.map((name) => ({ name, deleted: true })) as ObjectRows[K][]));
    };
    await list.refresh(['B']);
    expect(batches.at(-1)).toEqual(['B']);
    expect(list.getState().rows).toEqual([{ name: 'A', depth: 1 }, { name: 'B', depth: 1, deleted: true }]);
  });

  it('knows whether the timer or the user started the last read', async () => {
    const { s } = source(['A'], (name) => ({ name }));
    const list = new ObjectList(s, 'c', 'queues');
    await list.reload();
    expect(list.getState().automatic).toBe(false);
    await list.refresh(['A'], true);
    expect(list.getState().automatic).toBe(true);
    await list.refresh(['A']);
    expect(list.getState().automatic).toBe(false);
  });

  it('drops objects that are gone on reload', async () => {
    const { s } = source(['A', 'B'], (name) => ({ name }));
    const list = new ObjectList(s, 'c', 'queues');
    await list.reload();
    s.names = ['B', 'C'];
    await list.reload();
    expect(list.getState().rows.map((r) => r.name)).toEqual(['B', 'C']);
  });

  it('ignores the results of a superseded or stopped load', async () => {
    const { s, batches } = source(Array.from({ length: 500 }, (_, i) => `Q${i}`), (name) => ({ name }));
    const list = new ObjectList(s, 'c', 'queues');
    const first = list.reload();
    list.stop();
    await first;
    expect(batches).toEqual([]);
    expect(list.busy).toBe(false);
  });

  it('tells that the user cancelled a read, until the next one', async () => {
    const { s } = source(['A'], (name) => ({ name }));
    const list = new ObjectList(s, 'c', 'queues');
    const first = list.reload();
    list.cancel();
    await first;
    expect(list.getState()).toMatchObject({ cancelled: true, loadingNames: false, progress: undefined });
    await list.reload();
    expect(list.getState()).toMatchObject({ cancelled: false, rows: [{ name: 'A' }] });
    list.cancel(); // nothing runs
    expect(list.getState().cancelled).toBe(false);
  });

  it('keeps the rows and reports the error when a batch fails', async () => {
    const { s } = source(['A'], (name) => ({ name, depth: 1 }));
    const list = new ObjectList(s, 'c', 'queues');
    await list.reload();
    s.fail = true;
    await list.refresh(['A']);
    expect(list.getState()).toMatchObject({ rows: [{ name: 'A', depth: 1 }], error: { message: 'Connection lost' }, progress: undefined });
  });
});
