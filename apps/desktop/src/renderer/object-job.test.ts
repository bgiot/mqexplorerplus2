import { describe, expect, it } from 'vitest';
import { ObjectJob } from './object-job.ts';

const error = (reasonCode: number) => ({ message: 'No', reasonCode, details: {} });

describe('ObjectJob (EXP-005)', () => {
  it('goes on after an error and keeps it', async () => {
    const job = new ObjectJob();
    const seen: unknown[] = [];
    const handled = await job.run('Working…', ['A', 'B', 'C'], (name) => {
      seen.push([name, job.getState().running?.done]);
      return Promise.resolve(name === 'B' ? error(2035) : undefined);
    });
    expect(seen).toEqual([['A', 0], ['B', 1], ['C', 2]]);
    expect(handled).toEqual(['A', 'B', 'C']);
    expect(job.getState()).toEqual({ running: undefined, errors: [{ name: 'B', error: error(2035) }] });
    await job.run('Again…', ['A'], () => Promise.resolve(undefined));
    expect(job.getState().errors).toEqual([]);
  });

  it('ends when the connection is lost', async () => {
    const job = new ObjectJob();
    expect(await job.run('Working…', ['A', 'B'], () => Promise.resolve(error(2009)))).toEqual(['A']);
  });

  it('works through messages in chunks, and tells how far it got', async () => {
    const job = new ObjectJob();
    const items = Array.from({ length: 250 }, (_, i) => i);
    const summary = (n: number) => `${n} moved`;
    const seen: unknown[] = [];
    await job.runChunks('Moving…', 'Q', items, (chunk) => {
      seen.push([chunk.length, job.getState().running?.done]);
      return Promise.resolve({ ok: true, value: chunk.length });
    }, summary);
    expect(seen).toEqual([[100, 0], [100, 100], [50, 200]]);
    expect(job.getState()).toEqual({ running: undefined, errors: [], notice: undefined });

    await job.runChunks('Moving…', 'Q', items, () => {
      job.stop();
      return Promise.resolve({ ok: true, value: 99 }); // one was gone
    }, summary);
    expect(job.getState()).toEqual({ running: undefined, errors: [], notice: '99 moved' });

    await job.runChunks('Copying…', 'Q', items, (chunk) => Promise.resolve({ ok: true, value: chunk.length }), summary, (n) => `${n} copied`);
    expect(job.getState()).toMatchObject({ errors: [], notice: undefined, result: '250 copied' });

    let calls = 0;
    await job.runChunks('Moving…', 'Q', items, () => Promise.resolve(calls++ === 0 ? { ok: true, value: 100 } : { ok: false, error: error(2053) }), summary, () => 'done');
    expect(calls).toBe(2);
    expect(job.getState()).toEqual({ running: undefined, errors: [{ name: 'Q', error: error(2053) }], notice: '100 moved' });

    // Messages are deleted one by one, so part of the chunk that failed is gone as well.
    calls = 0;
    const halfway = { ...error(2016), details: { Deleted: '60' } };
    await job.runChunks('Deleting…', 'Q', items, () => Promise.resolve(calls++ === 0 ? { ok: true, value: 100 } : { ok: false, error: halfway }), summary);
    expect(job.getState()).toMatchObject({ errors: [{ error: halfway }], notice: '160 moved' });
  });

  it('stops after the current object, and refuses a second job meanwhile', async () => {
    const job = new ObjectJob();
    const handled = await job.run('Working…', ['A', 'B'], async (_name, control) => {
      expect(await job.run('Other…', ['X'], () => Promise.resolve(undefined))).toEqual([]);
      control.report('10 deleted');
      expect(job.getState().running).toEqual({ title: 'Working…', done: 0, total: 2, detail: '10 deleted' });
      job.stop();
      expect(control.stopped()).toBe(true);
      return undefined;
    });
    expect(handled).toEqual(['A']);
  });
});
