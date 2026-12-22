/**
 * MQ worker: an Electron utility process that owns one queue manager connection (ARC-010).
 * Main starts it with the environment that selects the IBM MQ client (ARC-025), sends it validated
 * requests and gets back plain data or an MqError (ARC-032). MQ calls here are blocking and run one
 * at a time, which keeps a connection's calls serialised (MQO-055).
 */
import type { MqError, QueueManagerConnection } from '@mqx/mq-core';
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

async function handle(request: WorkerRequest): Promise<unknown> {
  switch (request.type) {
    case 'connect': {
      const mq = await loadMq();
      if (connection) throw plainError('This worker is already connected');
      connection = await mq.IbmQueueManagerConnection.connect(request.params);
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
    case 'readBodies':
      return connected().readBodies(request.queue, request.keys);
    case 'matchTexts':
      return connected().matchTexts(request.queue, request.keys, request.text);
    case 'putMessages':
      return connected().putMessages(request.request);
    case 'deleteMessages':
      return connected().deleteMessages(request.queue, request.keys);
    case 'forwardMessages':
      return connected().forwardMessages(request.queue, request.keys, request.destination);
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
    case 'disconnect': {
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
