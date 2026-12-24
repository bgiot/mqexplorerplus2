# IPC and MQ workers (ARC-010 to ARC-012, ARC-030 to ARC-033)

## Shape of the traffic

```
Renderer ──invoke──▶ Main ──postMessage──▶ MQ worker      request/response
Renderer ◀═══════ MessagePort ═══════════▶ MQ worker      streams (browse, dump, bulk)
```

Main routes requests and owns worker lifecycles. For streams, main creates a `MessageChannelMain`, gives one port to the worker and the other to the renderer, and steps out of the data path, so a 50 000-row browse never passes through main.

## The contract module (ARC-030)

`apps/desktop/src/shared/ipc-contract.ts` holds the layers together. What it builds on:

| File in `shared/` | Holds |
|---|---|
| `api.ts` | `MqxApi`: what the page can call, with the type of every answer |
| `channels.ts` | The channel names, under the same keys as `MqxApi`. The only place they exist. |
| `schemas.ts` | The zod schemas, including `WorkerRequestSchema` |
| `ipc-contract.ts` | `requests`: the schema of each method. `WorkerValues`: the answer to each worker request. |

```ts
export const requests = {
  listObjects: S.ListObjectsRequestSchema,
  chooseTextFile: S.NothingSchema,          // takes no input
  // ...
} satisfies Record<Method, z.ZodType>;      // a method without a schema does not compile

export type Sent<K extends Method> = z.input<(typeof requests)[K]>;       // preload
export type Received<K extends Method> = z.output<(typeof requests)[K]>;  // main, after the check
export type Reply<K> = Awaited<ReturnType<MqxApi[K]>>;

export interface WorkerValues {
  list: string[];
  startBrowse: number;
  // ... one entry per `type` in WorkerRequestSchema
}
```

Requests are checked at run time, by main and again by the worker, because the page is not trusted. Answers come from our own code and are checked by the compiler only.

zod drops fields it does not know, so a field added to a hand-written type but not to its schema would vanish on the way. `ipc-contract.test.ts` compares the two with every optional field required. Add a line there for each new request type written by hand. Write `satisfies z.ZodType<Settings>` behind such a schema, never `: z.ZodType<Settings>` in front: the annotation replaces the inferred type, and the test would compare the hand-written type with itself.

## Main: one table of handlers

```ts
type Handlers = { [K in Method]: (request: Received<K>) => Promise<Reply<K>> };

const handlers: Handlers = {
  openQueueManager: connections.open,
  startBrowse: (r) => connections.ask(r.connectionId, { type: 'startBrowse', request: r.request }),
  // ...
};
```

A missing handler or an answer of another type does not compile. `ipc.ts` registers the whole table through one function that checks the sender (security.md), validates the request and logs failures, so a handler cannot skip it. A handler only passes the request on; the work is done in the module that owns the subject. `connections.ask` returns the type that `WorkerValues` gives for the request: do not cast its result.

The worker has the same kind of table, over `WorkerRequest['type']`. Give each request its own member in `WorkerRequestSchema`, also when two look the same.

Return `{ ok, value | error }` instead of throwing across IPC: Electron flattens thrown errors to a message string and loses the reason code.

## Preload: a narrow API

```ts
import type { Method, Reply, Sent } from '../shared/ipc-contract.ts';   // types only: no zod in the preload

const invoke = <K extends Method>(method: K, request: Sent<K>): Promise<Reply<K>> => ipcRenderer.invoke(Channels[method], request);

const api: MqxApi = {
  listObjects: (connectionId, kind) => invoke('listObjects', { connectionId, kind }),
  // one function per use case, nothing generic
};

contextBridge.exposeInMainWorld('mqx', api);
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
