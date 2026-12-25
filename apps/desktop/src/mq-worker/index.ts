/**
 * MQ worker: an Electron utility process that owns one queue manager connection (ARC-010).
 * Main starts it with the environment that selects the IBM MQ client (ARC-025), sends it validated
 * requests and gets back plain data or an MqError (ARC-032). MQ calls here are blocking and run one
 * at a time, which keeps a connection's calls serialised (MQO-055).
 */
import { readFile } from 'node:fs/promises';
import { createLoad, createUnload, decodeTextFile, type DumpJob } from '@mqx/engine';
import type { MqError, QueueManagerConnection } from '@mqx/mq-core';
import type { WorkerValues } from '../shared/ipc-contract.ts';
import { WorkerRequestSchema, type WorkerReply, type WorkerRequest } from '../shared/schemas.ts';
import type * as MqIbmModule from '@mqx/mq-ibm';

type MqIbm = typeof MqIbmModule;

const parentPort = process.parentPort;
let connection: QueueManagerConnection | undefined;
let mqIbm: MqIbm | undefined;

/** Loading ibmmq loads the MQ C library; report a clear error if that fails instead of crashing (ARC-021). */
async function loadMq(): Promise<MqIbm> {
  if (mqIbm) return mqIbm;
  try {
    mqIbm = await import('@mqx/mq-ibm');
    return mqIbm;
  } catch (e) {
    throw plainError('IBM MQ client libraries could not be loaded', e);
  }
}

function plainError(message: string, cause?: unknown): MqError {
  const detail = cause instanceof Error ? cause.message : cause === undefined ? undefined : String(cause);
  return { message: detail ? `${message}: ${detail}` : message, details: {} };
}

function toError(e: unknown, mq: MqIbm | undefined): MqError {
  if (mq && e instanceof mq.MqOperationError) return e.error;
  if (typeof e === 'object' && e !== null && 'message' in e && 'details' in e) return e as MqError;
  return plainError('Unexpected error in the MQ worker', e);
}

function connected(): QueueManagerConnection {
  if (!connection) throw plainError('Not connected');
  return connection;
}

const dumpJobs = new Map<string, DumpJob>();

/** A job has its own connection (ARC-011), so this one stays free for the rest of the document. */
async function createDump({ jobId, request }: Extract<WorkerRequest, { type: 'startDump' }>): Promise<DumpJob> {
  const qm = connected();
  const failed = (e: unknown) => toError(e, mqIbm);
  if (request.type === 'check') return createLoad({ path: request.path, toError: failed });
  const { queue, path, options } = request;
  const transaction = options.transactionSize !== undefined;
  if (request.type === 'load') {
    const session = await qm.openLoad({ queue, context: request.options.context, transaction });
    return createLoad({ path, session, options: request.options, toError: failed });
  }
  const { remove, convert } = request.options;
  const session = await qm.openUnload({ queue, keys: request.keys, filter: request.filter, remove, transaction, convert });
  return createUnload({ session, path, id: jobId, queueManager: qm.info.name, queue, options: request.options, toError: failed });
}

function dumpJob(jobId: string): DumpJob {
  const job = dumpJobs.get(jobId);
  if (!job) throw plainError('This dump has ended');
  return job;
}

/** Puts a file as one message (MSG-067). */
async function putFile({ path, request: { asText, ...request } }: Extract<WorkerRequest, { type: 'putFile' }>): Promise<number> {
  let data: Buffer;
  try {
    data = await readFile(path);
  } catch (e) {
    throw plainError(`The file could not be read (${(e as NodeJS.ErrnoException).code ?? 'unknown error'})`);
  }
  return connected().putMessages(asText ? { ...request, texts: [decodeTextFile(data)] } : { ...request, texts: [], data });
}

type Handlers = { [T in WorkerRequest['type']]: (request: Extract<WorkerRequest, { type: T }>) => Promise<WorkerValues[T]> };

const handlers: Handlers = {
  connect: async ({ params, avoidPcf }) => {
    const mq = await loadMq();
    if (connection) throw plainError('This worker is already connected');
    connection = await mq.IbmQueueManagerConnection.connect(params, { avoidPcf });
    const ccsid = await connection.readCcsid();
    return { ...connection.info, ...(ccsid === undefined ? {} : { ccsid }) };
  },
  list: async ({ kind, filter }) => {
    if (kind === 'queues') return connected().listQueueNames(filter);
    if (kind === 'channels') return connected().listChannelNames(filter);
    return connected().listListenerNames(filter);
  },
  describe: async ({ kind, names }) => {
    if (kind === 'queues') return connected().describeQueues(names);
    if (kind === 'channels') return connected().describeChannels(names);
    return connected().describeListeners(names);
  },
  startBrowse: async ({ request }) => connected().startBrowse(request),
  browseNext: async ({ browseId, max }) => connected().browseNext(browseId, max),
  stopBrowse: async ({ browseId }) => {
    await connected().stopBrowse(browseId);
    return null;
  },
  readMessage: async ({ queue, key, maxBytes }) => connected().readMessage(queue, key, maxBytes),
  readProperties: async ({ queue, key }) => connected().readProperties(queue, key),
  readBodies: async ({ queue, keys }) => connected().readBodies(queue, keys),
  matchBodies: async ({ queue, keys, criterion }) => connected().matchBodies(queue, keys, criterion),
  putMessages: async ({ request }) => connected().putMessages(request),
  putFile,
  deleteMessages: async ({ queue, keys }) => connected().deleteMessages(queue, keys),
  forwardMessages: async ({ queue, keys, destination, copy }) => connected().forwardMessages(queue, keys, destination, copy),
  changeQueue: async ({ name, change }) => {
    await connected().changeQueue(name, change);
    return null;
  },
  emptyQueue: async ({ name }) => connected().emptyQueue(name),
  changeChannel: async ({ name, change }) => {
    await connected().changeChannel(name, change);
    return null;
  },
  changeListener: async ({ name, change }) => {
    await connected().changeListener(name, change);
    return null;
  },
  startDump: async (request) => {
    dumpJobs.set(request.jobId, await createDump(request));
    return null;
  },
  stepDump: async ({ jobId }) => {
    const progress = dumpJob(jobId).step();
    if (progress.end) dumpJobs.delete(jobId);
    return progress;
  },
  stopDump: async ({ jobId }) => {
    const progress = dumpJob(jobId).stop();
    dumpJobs.delete(jobId);
    return progress;
  },
  disconnect: async () => {
    for (const job of dumpJobs.values()) job.stop();
    dumpJobs.clear();
    await connection?.disconnect();
    connection = undefined;
    return null;
  },
};

/** Always a promise: the handlers are async, so what they throw is a rejection. */
function handle<T extends WorkerRequest['type']>(request: Extract<WorkerRequest, { type: T }>): Promise<WorkerValues[T]> {
  const handler = handlers[request.type as T];
  return handler(request);
}

parentPort.on('message', (event: Electron.MessageEvent) => {
  const parsed = WorkerRequestSchema.safeParse(event.data);
  if (!parsed.success) {
    // Never echo the payload: it may hold a password (NFR-021).
    const id = typeof (event.data as { id?: unknown })?.id === 'number' ? (event.data as { id: number }).id : -1;
    parentPort.postMessage({ id, ok: false, error: plainError('Invalid request to the MQ worker') } satisfies WorkerReply);
    return;
  }
  const request = parsed.data;
  handle(request).then(
    (value) => parentPort.postMessage({ id: request.id, ok: true, value } satisfies WorkerReply),
    (e: unknown) => parentPort.postMessage({ id: request.id, ok: false, error: toError(e, mqIbm) } satisfies WorkerReply),
  );
});
