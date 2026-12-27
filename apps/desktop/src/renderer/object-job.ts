/**
 * Runs an action on several objects, one after the other (EXP-005). An error on one object is kept and the others
 * go on, unless the connection is lost. One job at a time per tab.
 */
import { isReconnectReason, type MqError } from '@mqx/mq-core';
import type { Result } from '../shared/types.ts';

/** Messages handled between two looks at Cancel. */
const CHUNK_SIZE = 100;

export interface JobState {
  running: { title: string; done: number; total?: number | undefined; detail?: string } | undefined;
  errors: readonly { name: string; error: MqError }[];
  /** How far a job got that did not finish. */
  notice?: string | undefined;
  /** What a job has to tell that went well. */
  result?: string | undefined;
  /** The file it wrote, to show in its folder. */
  fileId?: string | undefined;
}

export interface TaskEnd {
  error?: MqError | undefined;
  notice?: string | undefined;
  result?: string | undefined;
  fileId?: string | undefined;
}

const NOTHING_TO_TELL = { errors: [], notice: undefined, result: undefined, fileId: undefined };

export interface JobControl {
  /** Extra text next to the progress, for a step that takes long. */
  report: (detail: string) => void;
  stopped: () => boolean;
}

export type JobStep = (name: string, control: JobControl) => Promise<MqError | undefined>;

export class ObjectJob {
  private state: JobState = { running: undefined, errors: [] };
  private readonly listeners = new Set<() => void>();
  private stopping = false;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getState = (): JobState => this.state;

  private set(patch: Partial<JobState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  /** Returns the names that were handled, with or without an error: their rows may have changed. */
  async run(title: string, names: readonly string[], step: JobStep): Promise<string[]> {
    if (this.state.running) return [];
    this.stopping = false;
    this.set(NOTHING_TO_TELL);
    const handled: string[] = [];
    for (const name of names) {
      if (this.stopping) break;
      const progress = { title, done: handled.length, total: names.length };
      this.set({ running: progress });
      const error = await step(name, {
        report: (detail) => this.set({ running: { ...progress, detail } }),
        stopped: () => this.stopping,
      });
      handled.push(name);
      if (error) {
        this.set({ errors: [...this.state.errors, { name, error }] });
        if (isReconnectReason(error.reasonCode)) break;
      }
    }
    this.set({ running: undefined });
    return handled;
  }

  /**
   * Works through many messages of one object, a chunk at a time. The step returns how many messages it handled;
   * `summary` tells how far it got when it is cancelled or fails, `result` what it did otherwise. False when another job is running.
   */
  async runChunks<T>(
    title: string,
    name: string,
    items: readonly T[],
    step: (chunk: T[]) => Promise<Result<number>>,
    summary: (handled: number) => string,
    result?: (handled: number) => string,
  ): Promise<boolean> {
    if (this.state.running) return false;
    this.stopping = false;
    this.set(NOTHING_TO_TELL);
    let handled = 0;
    let complete = true;
    for (let done = 0; done < items.length; done += CHUNK_SIZE) {
      if (this.stopping) {
        this.set({ notice: summary(handled) });
        complete = false;
        break;
      }
      this.set({ running: { title, done, total: items.length } });
      const answer = await step(items.slice(done, done + CHUNK_SIZE));
      if (!answer.ok) {
        handled += Number(answer.error.details['Deleted'] ?? 0); // deleted one by one, so part of this chunk may be gone
        this.set({ errors: [{ name, error: answer.error }], notice: summary(handled) });
        complete = false;
        break;
      }
      handled += answer.value;
    }
    this.set({ running: undefined, ...(complete && result ? { result: result(handled) } : {}) });
    return true;
  }

  /** Runs work that keeps its own count. It tells how it ended. False when another job is running. */
  async runTask(
    title: string,
    name: string,
    task: (control: { progress: (done: number, total?: number, title?: string) => void; stopped: () => boolean }) => Promise<TaskEnd>,
  ): Promise<boolean> {
    if (this.state.running) return false;
    this.stopping = false;
    this.set({ ...NOTHING_TO_TELL, running: { title, done: 0 } });
    const { error, ...end } = await task({
      progress: (done, total, newTitle) => this.set({ running: { title: newTitle ?? title, done, total } }),
      stopped: () => this.stopping,
    });
    this.set({ ...end, errors: error ? [{ name, error }] : [], running: undefined });
    return true;
  }

  /** Ends the job after the current object or chunk, or earlier when the step looks at `stopped`. */
  readonly stop = (): void => {
    this.stopping = true;
  };

  readonly clearErrors = (): void => this.set(NOTHING_TO_TELL);
}
