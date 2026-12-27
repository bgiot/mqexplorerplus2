/** Runs the dump jobs of the MQ worker for the page (spec 06). */
import type { MqError } from '@mqx/mq-core';
import type { MqxApi } from '../shared/api.ts';
import type { DumpFile, DumpProgress, DumpRequest, Result } from '../shared/types.ts';
import type { TaskEnd } from './object-job.ts';

type DumpApi = Pick<MqxApi, 'startDump' | 'stepDump' | 'stopDump'>;

/** Steps a job to its end, or stops it when asked. */
export async function runDump(
  api: DumpApi,
  connectionId: string,
  request: DumpRequest,
  onProgress: (messages: number) => void,
  stopped: () => boolean,
): Promise<Result<DumpProgress & { stopped: boolean }>> {
  const job = await api.startDump(connectionId, request);
  if (!job.ok) return job;
  for (;;) {
    const stop = stopped();
    const step = await (stop ? api.stopDump(connectionId, job.value) : api.stepDump(connectionId, job.value));
    if (!step.ok) return step;
    if (stop || step.value.end) return { ok: true, value: { ...step.value, stopped: stop } };
    onProgress(step.value.messages);
  }
}

const count = (n: number): string => `${n} message(s)`;
const sentences = (...parts: (string | undefined)[]): string => parts.filter((p) => p).join(' ');

/** What to tell after an unload (DMP-035, DMP-036). `removed`: the messages in the file are no longer on the queue. */
export function unloadEnd(file: string, removed: boolean, end: DumpProgress & { stopped: boolean }): TaskEnd {
  const unconverted = end.unconverted > 0 ? `${count(end.unconverted)} could not be converted and were written as they are.` : undefined;
  if (!end.stopped && !end.error) return { result: sentences(`File '${file}' generated. It contains ${count(end.messages)}.`, end.warning, unconverted) };
  const kept = removed && end.messages > 0 ? `Stopped: ${count(end.messages)} were moved to the file '${file}'. The others are still on the queue.` : 'Stopped: no file was generated.';
  return { error: end.error, notice: sentences(kept, end.warning, unconverted) };
}

export function loadEnd(total: number, end: DumpProgress & { stopped: boolean }): TaskEnd {
  if (!end.stopped && !end.error) return { result: `${count(end.messages)} loaded.` };
  return { error: end.error, notice: sentences(`Stopped: ${end.messages} of ${count(total)} were loaded.`, end.warning) };
}

/** The verdict of a check (DMP-040). */
export type DumpCheck = { valid: true; messages: number } | { valid: false; error: MqError };

export async function checkDump(api: DumpApi, connectionId: string, file: DumpFile, onProgress: (messages: number) => void, stopped: () => boolean): Promise<DumpCheck | undefined> {
  const r = await runDump(api, connectionId, { type: 'check', fileId: file.fileId }, onProgress, stopped);
  if (!r.ok) return { valid: false, error: r.error };
  if (r.value.error) return { valid: false, error: r.value.error };
  return r.value.stopped ? undefined : { valid: true, messages: r.value.messages };
}

/** As v1: `<queue manager>_<queue>_<yyyyMMddHHmmss>`. */
export function dumpFileName(queueManager: string, queue: string, now: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const time = [now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds()].map(two).join('');
  return `${queueManager}_${queue}_${now.getFullYear()}${time}`;
}
