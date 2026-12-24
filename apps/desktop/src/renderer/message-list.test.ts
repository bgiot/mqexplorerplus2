import { describe, expect, it } from 'vitest';
import type { BrowseChunk, BrowseRequest, MessageSummary } from '@mqx/mq-core';
import type { Result } from '../shared/types.ts';
import { copyKeys, MessageList, type MessageSource } from './message-list.ts';

const id = (n: number) => String(n).padStart(48, '0');
const message = (index: number): MessageSummary => ({
  index, msgId: id(index), correlId: id(0), groupId: id(0), length: 1, format: 'MQSTR', priority: 0, ccsid: 819, encoding: 273, sequence: 1,
});

/** A queue of `size` messages, of which every second one matches when a text is searched. */
function fakeQueue(size: number) {
  const requests: BrowseRequest[] = [];
  const stopped: number[] = [];
  const positions = new Map<number, number>();
  const fake = {
    size,
    gone: false,
    onNext: undefined as (() => void) | undefined,
    matched: [] as number[],
    source: {
      matchBodies: (_c: string, _q: string, keys: { msgId: string }[]) => {
        // Answers for two messages at a time, as the worker may do; message 6 is gone.
        const answers = keys.slice(0, 2).map((k) => Number(k.msgId));
        fake.matched.push(...answers);
        return Promise.resolve({ ok: true, value: answers.map((n) => (n === 6 ? null : n % 4 === 0)) });
      },
      describeObjects: () => Promise.resolve({ ok: true, value: [{ name: 'Q', depth: size }] }),
      startBrowse: (_c: string, request: BrowseRequest) => {
        requests.push(request);
        positions.set(requests.length, fake.gone ? 0 : (request.after?.index ?? 0));
        return Promise.resolve({ ok: true, value: requests.length });
      },
      browseNext: (_c: string, browse: number, max: number): Promise<Result<BrowseChunk>> => {
        fake.onNext?.();
        const start = positions.get(browse) ?? 0;
        const count = Math.min(max, fake.size - start);
        const all = Array.from({ length: count }, (_, i) => message(start + i + 1));
        positions.set(browse, start + count);
        const text = requests[browse - 1]?.criteria.text;
        const restarted = fake.gone;
        fake.gone = false;
        const last = all.at(-1) ?? requests[browse - 1]?.after;
        return Promise.resolve({
          ok: true,
          value: { messages: text ? all.filter((m) => m.index % 2 === 0) : all, browsed: count, end: count < max, restarted, ...(last ? { last } : {}) },
        });
      },
      stopBrowse: (_c: string, browse: number) => {
        stopped.push(browse);
        return Promise.resolve({ ok: true, value: null });
      },
    } as unknown as MessageSource,
  };
  return { fake, requests, stopped };
}

describe('MessageList', () => {
  it('stops at the limit, then continues with the numbering', async () => {
    const { fake, stopped } = fakeQueue(260);
    const list = new MessageList(fake.source, 'c', 'Q');
    await list.search({}, 150);
    expect(list.getState()).toMatchObject({ ended: 'limit', browsing: undefined, queue: { depth: 260 } });
    expect(list.getState().rows).toHaveLength(150);
    expect(stopped).toEqual([1]);
    await list.continue({}, 150);
    expect(list.getState().ended).toBe('end');
    expect(list.getState().rows.map((r) => r.index)).toEqual(Array.from({ length: 260 }, (_, i) => i + 1));
  });

  it('counts every message read against the limit, matching or not (MSG-021)', async () => {
    const { fake, requests } = fakeQueue(100);
    const list = new MessageList(fake.source, 'c', 'Q');
    await list.search({ text: 'x' }, 11);
    expect(list.getState().rows.map((r) => r.index)).toEqual([2, 4, 6, 8, 10]);
    await list.continue({ text: 'x' }, 2);
    expect(requests[1]?.after?.index).toBe(11); // after the last message read, not the last match
  });

  it('empties the list when browsing restarted from the top', async () => {
    const { fake } = fakeQueue(5);
    const list = new MessageList(fake.source, 'c', 'Q');
    await list.search({}, 3);
    fake.gone = true;
    await list.continue({}, 10);
    expect(list.getState().rows.map((r) => r.index)).toEqual([1, 2, 3, 4, 5]);
  });

  it('cancels between two chunks and releases the browse (MSG-026)', async () => {
    const { fake, stopped } = fakeQueue(1000);
    const list = new MessageList(fake.source, 'c', 'Q');
    let calls = 0;
    fake.onNext = () => {
      if (++calls === 3) list.cancel();
    };
    await list.search({}, 1000);
    expect(list.getState()).toMatchObject({ ended: 'cancelled', browsing: undefined });
    expect(list.getState().rows).toHaveLength(200);
    expect(stopped).toEqual([1]);
  });

  it('searches the loaded messages, always from the full list (MSG-023)', async () => {
    const { fake, requests } = fakeQueue(9);
    const list = new MessageList(fake.source, 'c', 'Q');
    await list.search({}, 8);
    await list.searchLoaded({ text: 'x' });
    expect(list.getState()).toMatchObject({ loaded: 8, filtering: undefined });
    expect(list.getState().rows.map((r) => r.index)).toEqual([4, 6, 8]); // 6 is gone and has no preview: like a message without text
    await list.searchLoaded({ priority: 0 });
    expect(list.getState().rows).toHaveLength(8);
    await list.searchLoaded({ priority: 9 });
    expect(list.getState()).toMatchObject({ rows: [], loaded: 8 });
    expect(requests).toHaveLength(1); // the queue was not browsed again

    list.showLoaded();
    expect(list.getState().rows).toHaveLength(8);
    await list.searchLoaded({ priority: 9 });
    await list.continue({}, 5);
    expect(list.getState().rows.map((r) => r.index)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(list.getState().loaded).toBeUndefined();
  });

  it('searches bytes in the bodies of the loaded messages, where one that is gone never matches (MSG-028)', async () => {
    const { fake } = fakeQueue(8);
    const list = new MessageList(fake.source, 'c', 'Q');
    await list.search({}, 8);
    await list.searchLoaded({ hex: { in: 'data', digits: 'ff' } });
    expect(list.getState().rows.map((r) => r.index)).toEqual([4, 8]);
    fake.matched = [];
    await list.searchLoaded({ hex: { in: 'msgId', digits: '07' } });
    expect(list.getState().rows.map((r) => r.index)).toEqual([7]);
    expect(fake.matched).toEqual([]); // the IDs are known here
  });

  it('refreshes with the criteria of the last search', async () => {
    const { fake, requests } = fakeQueue(4);
    const list = new MessageList(fake.source, 'c', 'Q');
    await list.search({ priority: 0 }, 10);
    await list.refresh();
    expect(requests.map((r) => r.criteria)).toEqual([{ priority: 0 }, { priority: 0 }]);
  });
});

describe('copyKeys (MSG-041)', () => {
  it('tells messages with the same IDs apart, in queue order', () => {
    const twin = (index: number) => ({ ...message(index), msgId: id(7) });
    const all = [twin(3), message(2), twin(1), twin(4)]; // sorted another way in the list
    expect(copyKeys([twin(4), message(2), twin(3)], all)).toEqual([
      { msgId: id(2), correlId: id(0), nth: 0 },
      { msgId: id(7), correlId: id(0), nth: 1 },
      { msgId: id(7), correlId: id(0), nth: 2 },
    ]);
  });
});
