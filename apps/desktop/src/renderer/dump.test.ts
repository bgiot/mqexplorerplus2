import { describe, expect, it } from 'vitest';
import type { DumpProgress, DumpRequest } from '../shared/types.ts';
import { checkDump, dumpFileName, loadEnd, runDump, unloadEnd } from './dump.ts';
import { ObjectJob } from './object-job.ts';

const step = (messages: number, patch: Partial<DumpProgress> = {}): DumpProgress => ({ messages, unconverted: 0, end: false, ...patch });
const error = { message: 'Failed', details: {} };
const request: DumpRequest = { type: 'check', fileId: 'f' };

/** Answers with these steps; stopping always ends with `atStop`. */
function fakeApi(steps: DumpProgress[], atStop = step(0, { end: true })) {
  const calls: string[] = [];
  return {
    calls,
    startDump: () => Promise.resolve({ ok: true as const, value: 'job' }),
    stepDump: () => {
      calls.push('step');
      return Promise.resolve({ ok: true as const, value: steps.shift() ?? step(0, { end: true }) });
    },
    stopDump: () => {
      calls.push('stop');
      return Promise.resolve({ ok: true as const, value: atStop });
    },
  };
}

describe('dump jobs in the page', () => {
  it('steps a job to its end and passes the progress on', async () => {
    const seen: number[] = [];
    const r = await runDump(fakeApi([step(1), step(2), step(3, { end: true })]), 'c', request, (n) => seen.push(n), () => false);
    expect(r).toEqual({ ok: true, value: { ...step(3), end: true, stopped: false } });
    expect(seen).toEqual([1, 2]);
  });

  it('stops the job in the worker, so what is open is undone', async () => {
    const api = fakeApi([step(1), step(2)], step(1, { end: true }));
    let stop = false;
    const r = await runDump(api, 'c', request, (n) => (stop = n === 2), () => stop);
    expect(api.calls).toEqual(['step', 'step', 'stop']);
    expect(r).toMatchObject({ value: { messages: 1, stopped: true } });
  });

  it('tells whether a file is valid', async () => {
    const file = { fileId: 'f', name: 'x' };
    const check = (steps: DumpProgress[], stopped = false) => checkDump(fakeApi(steps), 'c', file, () => undefined, () => stopped);
    expect(await check([step(4, { end: true })])).toEqual({ valid: true, messages: 4 });
    expect(await check([step(1, { end: true, error })])).toEqual({ valid: false, error });
    expect(await check([], true)).toBeUndefined();
  });

  it('says how it ended', () => {
    const ended = { ...step(5), end: true, stopped: false };
    expect(unloadEnd('q', true, ended)).toEqual({ result: "File 'q' generated. It contains 5 message(s)." });
    expect(unloadEnd('q', false, { ...ended, unconverted: 2 }).result).toContain('2 message(s) could not be converted');
    expect(unloadEnd('q', false, { ...ended, messages: 0, error })).toEqual({ error, notice: 'Stopped: no file was generated.' });
    expect(unloadEnd('q', true, { ...ended, stopped: true, warning: 'Careful.' }).notice).toBe(
      "Stopped: 5 message(s) were moved to the file 'q'. The others are still on the queue. Careful.",
    );
    expect(loadEnd(5, ended)).toEqual({ result: '5 message(s) loaded.' });
    expect(loadEnd(9, { ...ended, error })).toEqual({ error, notice: 'Stopped: 5 of 9 message(s) were loaded.' });
  });

  it('names files as v1 did', () => {
    expect(dumpFileName('QM1', 'A.B', new Date(2026, 0, 2, 3, 4, 5))).toBe('QM1_A.B_20260102030405');
  });
});

it('a task shows its own progress and result, which the next one clears', async () => {
  const job = new ObjectJob();
  await job.runTask('Working…', 'Q', async ({ progress }) => {
    progress(3, 10, 'Loading…');
    expect(job.getState().running).toEqual({ title: 'Loading…', done: 3, total: 10 });
    expect(await job.runTask('Other', 'Q', () => Promise.resolve({}))).toBe(false);
    return { result: 'Done.' };
  });
  expect(job.getState()).toMatchObject({ running: undefined, errors: [], result: 'Done.' });
  await job.runTask('Working…', 'Q', () => Promise.resolve({ error, notice: 'Half.' }));
  expect(job.getState()).toMatchObject({ errors: [{ name: 'Q', error }], notice: 'Half.', result: undefined });
});
