/**
 * MQ worker: an Electron utility process that owns one queue manager connection (ARC-010).
 * Main starts it with the environment that selects the IBM MQ client (ARC-025), sends it validated
 * requests and gets back plain data or an MqError (ARC-032). MQ calls here are blocking and run one
 * at a time, which keeps a connection's calls serialised (MQO-055).
 */
import { readFile } from 'node:fs/promises';
import type { MqError, QueueManagerConnection } from '@mqx/mq-core';
import { createLoad, createUnload, type DumpJob } from './dump-jobs.ts';
import { decodeTextFile } from '../shared/text-file.ts';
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

async function handle(request: WorkerRequest): Promise<unknown> {
  switch (request.type) {
    case 'connect': {
      const mq = await loadMq();
      if (connection) throw plainError('This worker is already connected');
      connection = await mq.IbmQueueManagerConnection.connect(request.params, { avoidPcf: request.avoidPcf });
      return connection.info;
    }
    case 'list': {
      if (request.kind === 'queues') return connected().listQueueNames(request.filter);
      if (request.kind === 'channels') return connected().listChannelNames(request.filter);
      return connected().listListenerNames(request.filter);
    }
    case 'describe': {
      if (request.kind === 'queues') return connected().describeQueues(request.names);
      if (request.kind === 'channels') return connected().describeChannels(request.names);
      return connected().describeListeners(request.names);
    }
    case 'startBrowse':
      return connected().startBrowse(request.request);
    case 'browseNext':
      return connected().browseNext(request.browseId, request.max);
    case 'stopBrowse':
      await connected().stopBrowse(request.browseId);
      return null;
    case 'readMessage':
      return connected().readMessage(request.queue, request.key, request.maxBytes);
    case 'readProperties':
      return connected().readProperties(request.queue, request.key);
    case 'readBodies':
      return connected().readBodies(request.queue, request.keys);
    case 'matchBodies':
      return connected().matchBodies(request.queue, request.keys, request.criterion);
    case 'putMessages':
      return connected().putMessages(request.request);
    case 'putFile':
      return putFile(request);
    case 'deleteMessages':
      return connected().deleteMessages(request.queue, request.keys);
    case 'forwardMessages':
      return connected().forwardMessages(request.queue, request.keys, request.destination, request.copy);
    case 'changeQueue':
      await connected().changeQueue(request.name, request.change);
      return null;
    case 'emptyQueue':
      return connected().emptyQueue(request.name);
    case 'changeChannel':
      await connected().changeChannel(request.name, request.change);
      return null;
    case 'changeListener':
      await connected().changeListener(request.name, request.change);
      return null;
    case 'startDump':
      dumpJobs.set(request.jobId, await createDump(request));
      return null;
    case 'stepDump': {
      const progress = dumpJob(request.jobId).step();
      if (progress.end) dumpJobs.delete(request.jobId);
      return progress;
    }
    case 'stopDump': {
      const progress = dumpJob(request.jobId).stop();
      dumpJobs.delete(request.jobId);
      return progress;
    }
    case 'disconnect': {
      for (const job of dumpJobs.values()) job.stop();
      dumpJobs.clear();
      await connection?.disconnect();
      connection = undefined;
      return null;
    }
  }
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
