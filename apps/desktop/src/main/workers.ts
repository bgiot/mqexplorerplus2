/**
 * Supervision of MQ workers (ARC-010, ARC-012): one utility process per connection, requests with
 * correlation ids and timeouts, and a clean "connection lost" when a worker dies.
 */
import { app, utilityProcess, type UtilityProcess } from 'electron';
import type { MqError } from '@mqx/mq-core';
import type { WorkerValues } from '../shared/ipc-contract.ts';
import { WorkerReplySchema, type WorkerRequest } from '../shared/schemas.ts';
import type { Result } from '../shared/types.ts';

/** Longer than the 30 s PCF wait (MQO-050), so the worker reports MQ timeouts itself. */
const REQUEST_TIMEOUT_MS = 90_000;

/** Never give up on these: the user must learn what happened. */
const WITHOUT_TIMEOUT = new Set<RequestType>([
  'putMessages',
  'putFile',
  'deleteMessages',
  'forwardMessages',
  'changeQueue',
  'emptyQueue',
  'changeChannel',
  'changeListener',
  'startDump',
  'stepDump',
  'stopDump',
]);

type Pending = { important: boolean; resolve: (r: Result<unknown>) => void; timer: NodeJS.Timeout | undefined };
export type RequestType = WorkerRequest['type'];
export type RequestBody<T extends RequestType> = Omit<Extract<WorkerRequest, { type: T }>, 'id'> & { type: T };

const lost = (message: string): MqError => ({ message, details: {} });

/** `pnpm debug` sets this port, so that a debugger can attach to the worker. Never in a packaged app: it would expose passwords. */
function debuggerArguments(): string[] {
  const port = process.env['MQX_INSPECT_WORKER'];
  return !app.isPackaged && port && /^\d+$/.test(port) ? [`--inspect=127.0.0.1:${port}`] : [];
}

export class MqWorker {
  private readonly child: UtilityProcess;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private exited = false;

  constructor(
    entry: string,
    env: Record<string, string>,
    name: string,
    private readonly onUnexpectedExit: () => void,
  ) {
    this.child = utilityProcess.fork(entry, [], { serviceName: `MQ worker ${name}`, env, stdio: 'pipe', execArgv: debuggerArguments() });
    // Worker output goes to the main log; it never contains secrets (the worker does not log requests).
    this.child.stdout?.on('data', (d: Buffer) => console.info(`[mq-worker ${name}] ${d.toString().trimEnd()}`));
    this.child.stderr?.on('data', (d: Buffer) => console.warn(`[mq-worker ${name}] ${d.toString().trimEnd()}`));
    this.child.on('message', (data: unknown) => this.onReply(data));
    this.child.on('exit', (code) => this.onExit(code));
  }

  private onReply(data: unknown): void {
    const parsed = WorkerReplySchema.safeParse(data);
    if (!parsed.success) return;
    const reply = parsed.data;
    const p = this.pending.get(reply.id);
    if (!p) return;
    this.pending.delete(reply.id);
    clearTimeout(p.timer);
    p.resolve(reply.ok ? { ok: true, value: reply.value } : { ok: false, error: reply.error });
  }

  private onExit(code: number): void {
    const expected = this.exited;
    this.exited = true;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, error: lost(`Connection lost: the MQ worker stopped (exit code ${code})`) });
    }
    this.pending.clear();
    if (!expected) {
      console.error(`The MQ worker stopped by itself (exit code ${code})`);
      this.onUnexpectedExit();
    }
  }

  /** `timeout` in milliseconds; `late` tells the user that it passed. */
  async request<T extends RequestType>(body: RequestBody<T>, timeout = REQUEST_TIMEOUT_MS, late = 'The MQ worker did not answer in time'): Promise<Result<WorkerValues[T]>> {
    if (this.exited) return { ok: false, error: lost('Connection lost') };
    const id = this.nextId++;
    const reply = await new Promise<Result<unknown>>((resolve) => {
      const timer = WITHOUT_TIMEOUT.has(body.type)
        ? undefined
        : setTimeout(() => {
            this.pending.delete(id);
            resolve({ ok: false, error: lost(late) });
          }, timeout);
      this.pending.set(id, { important: timer === undefined, resolve, timer });
      this.child.postMessage({ ...body, id });
    });
    return reply as Result<WorkerValues[T]>; // the handlers of the worker are held to the same types
  }

  /** An action that changes or copies messages, or changes an object, is running. */
  get busy(): boolean {
    return [...this.pending.values()].some((p) => p.important);
  }

  /** Stops a worker that is still busy connecting: it could not answer. */
  kill(): void {
    this.exited = true;
    this.child.kill();
  }

  /** Asks the worker to disconnect, then stops it (CON-061). */
  async stop(): Promise<void> {
    if (this.exited) return;
    await Promise.race([this.request({ type: 'disconnect' }), new Promise((r) => setTimeout(r, 5_000))]);
    this.kill();
  }
}
