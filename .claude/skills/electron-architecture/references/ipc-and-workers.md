# IPC and MQ workers (ARC-010 to ARC-012, ARC-030 to ARC-033)

## Shape of the traffic

```
Renderer ──invoke──▶ Main ──postMessage──▶ MQ worker      request/response
Renderer ◀═══════ MessagePort ═══════════▶ MQ worker      streams (browse, dump, bulk)
```

Main routes requests and owns worker lifecycles. For streams, main creates a `MessageChannelMain`, gives one port to the worker and the other to the renderer, and steps out of the data path, so a 50 000-row browse never passes through main.

## The contract module (ARC-030)

One module, for example `apps/desktop/src/shared/ipc-contract.ts`, imported by main, preload and worker. It is the only place channel names exist.

```ts
import { z } from 'zod';

export const contract = {
  'connection.open': {
    request: z.object({
      kind: z.enum(['local', 'remote']),
      queueManager: z.string().max(48),
      host: z.string().max(255).optional(),
      port: z.number().int().min(0).max(65535).optional(),
      channel: z.string().max(20).optional(),
      userId: z.string().max(1024).optional(),
      password: z.string().max(1024).optional(),   // never echoed back (ARC-013)
    }),
    response: z.object({ connectionId: z.string(), name: z.string(), platform: z.number() }),
  },
  'queue.list': {
    request: z.object({ connectionId: z.string(), filter: ObjectNameFilterSchema }),
    response: z.array(z.string()),
  },
  // ...
} as const;

export type Channel = keyof typeof contract;
export type Req<C extends Channel> = z.infer<(typeof contract)[C]['request']>;
export type Res<C extends Channel> = z.infer<(typeof contract)[C]['response']>;
```

Streams are declared the same way, with a schema for their start request and for each event:

```ts
export type StreamEvent<T> =
  | { type: 'progress'; count: number }
  | { type: 'item'; item: T }
  | { type: 'done'; total: number }
  | { type: 'error'; error: MqError };
// Renderer → worker on the same port: { type: 'cancel' }
```

## Main: one wrapper for every handler

```ts
export function handle<C extends Channel>(
  channel: C,
  fn: (req: Req<C>, event: IpcMainInvokeEvent) => Promise<Res<C>>,
): void {
  ipcMain.handle(channel, async (event, raw: unknown) => {
    assertTrustedSender(event);                       // security.md
    const req = contract[channel].request.parse(raw); // reject bad input
    try {
      return { ok: true, value: await fn(req, event) };
    } catch (err) {
      return { ok: false, error: toMqError(err) };    // ARC-032
    }
  });
}
```

Return `{ ok, value | error }` instead of throwing across IPC: Electron flattens thrown errors to a message string and loses the reason code.

## Preload: a narrow API

```ts
import { contextBridge, ipcRenderer } from 'electron';

const api = {
  connect: (req: Req<'connection.open'>) => ipcRenderer.invoke('connection.open', req) as Promise<Result<Res<'connection.open'>>>,
  listQueues: (req: Req<'queue.list'>) => ipcRenderer.invoke('queue.list', req) as Promise<Result<Res<'queue.list'>>>,
  // one function per use case, nothing generic
};

contextBridge.exposeInMainWorld('mqx', api);
export type MqxApi = typeof api;
```

- Never expose `ipcRenderer`, `invoke(channel, ...)`, or event emitters that hand back the raw `IpcRendererEvent`.
- Listeners passed from the page are wrapped so only the payload reaches them, and each subscription returns an unsubscribe function.
- `contextBridge` cannot carry a `MessagePort` into the page directly. Receive the port in the preload and forward it with `window.postMessage(message, '*', [port])`; the renderer picks it up in a `message` listener that checks `event.source === window` and the message tag. Wrap this in the preload so the page gets a small `AsyncIterable`-style helper.
- The renderer declares `window.mqx: MqxApi` in a `.d.ts`; it never imports from the preload source.

## MQ workers (ARC-010, ARC-011)

```ts
// main: start one worker per connection
const child = utilityProcess.fork(join(__dirname, '../mq-worker/index.js'), [], {
  serviceName: `mq-worker ${queueManager}`,
  stdio: 'pipe',
  env: workerEnv(),   // MQ_INSTALLATION_PATH etc. (ARC-021); no secrets in env
});
```

```ts
// worker entry
process.parentPort.on('message', (e) => {
  const msg = WorkerRequestSchema.parse(e.data);   // validate again in the worker
  const port = e.ports[0];                         // present for stream requests
  void dispatch(msg, port);
});
```

Rules:

- **`ibmmq` is imported only in the worker** (through `packages/mq-ibm`). MQI calls block; they must never run in main.
- **Long jobs get their own worker and connection** (dump create/load, forward, bulk delete, bulk put), so the explorer tab keeps working (ARC-011).
- **Requests to a worker have a timeout** and a correlation id. Main keeps a map of pending requests per worker and rejects them all if the worker exits.
- **Supervision (ARC-012):** on the child's `exit` event, mark the document disconnected, reject pending calls with an `MqError` ("connection lost"), close its stream ports, and offer Reconnect. Do not restart automatically while a unit of work may have been open; tell the user MQ backs it out (NFR-012).
- **Shutdown:** on document close or app quit, ask the worker to roll back any open unit of work and disconnect, wait a short time, then `kill()` it.
- **One connection object per worker,** owned by the worker. Handles (`HCONN`, `HOBJ`) never leave the worker.
- **Cancellation (NFR-010):** a `cancel` on the stream port aborts an `AbortController`; the browse/get loop checks `signal.aborted` between MQ calls and ends with `done` or a cancelled `error`.
- **Back-pressure:** send `item` events in batches (for example 200 summaries or 50 ms, whichever comes first), and keep message lists to summaries (ARC-033). Bodies come through a separate request when a message is selected.

## Data crossing boundaries

- Only structured-clone-safe data: plain objects, arrays, strings, numbers, booleans, `Uint8Array`, `null`. No class instances, functions, `Map` in contract types, or `Buffer`.
- Dates as ISO strings or epoch numbers; MQ put date/time stay as the raw MQ strings plus a parsed value, as spec 05 says.
- Every error is converted to `MqError` at the worker edge, with `reasonCode`, `reasonName`, `completionCode` and a `details` map (queue, connection, PCF error).

## Testing

- Contract schemas: unit tests with valid and invalid payloads.
- Handlers: test the pure function behind each handler with a fake `QueueManagerConnection`; no Electron needed.
- Worker: integration tests run `mq-ibm` against the Docker queue manager directly, outside Electron.
- End to end: Playwright's `_electron.launch` drives the packaged layout and checks streaming, cancel and the "connection lost" path (kill the worker process in the test).
