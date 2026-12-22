/**
 * Creating, checking and loading dump files (spec 06). A job works in short steps, so the page can show progress and
 * stop, and other requests of the connection get their turn. File access is synchronous like the MQ calls here.
 */
import { closeSync, fsyncSync, ftruncateSync, openSync, readSync, renameSync, rmSync, writeSync } from 'node:fs';
import { DEFAULT_DATA_WIDTH, asciiIdToEbcdic, dumpHeader, DumpFormatError, DumpReader, ebcdicIdToAscii, writeDumpMessage } from '@mqx/dump';
import { isReconnectReason, type LoadSession, type MqError, type RawMessage, type UnloadSession } from '@mqx/mq-core';
import type { DumpProgress, LoadOptions, UnloadOptions } from '../shared/types.ts';

const STEP_MS = 250;
const READ_BYTES = 64 * 1024;

/** Neither method throws: a failure is part of the answer, next to how far the job got. */
export interface DumpJob {
  step(): DumpProgress;
  /** Ends the job early. What was not committed is undone. */
  stop(): DumpProgress;
}

type ToError = (e: unknown) => MqError;

/** After these it is not known whether the queue manager did the last thing it was asked. */
const isUncertain = (error: MqError): boolean => isReconnectReason(error.reasonCode);

function fileProblem(message: string, e: unknown): MqError {
  const code = e instanceof Error && 'code' in e ? ` (${String(e.code)})` : '';
  return { message: message + code, details: {} };
}

/** Runs a file operation; a failure becomes an MqError that says so. */
function onFile<T>(what: string, op: () => T): T {
  try {
    return op();
  } catch (e) {
    throw fileProblem(what, e);
  }
}

const WRITE_FAILED = 'The dump file could not be written';

export function createUnload(params: {
  session: UnloadSession;
  path: string;
  /** Unique text for the name of the temporary file. */
  id: string;
  queueManager: string;
  queue: string;
  options: UnloadOptions;
  toError: ToError;
}): DumpJob {
  const { session, path, options, toError } = params;
  const transactional = options.remove && options.transactionSize !== undefined;
  // Once messages leave the queue the file is the only copy: it must have its final name whatever happens.
  const target = options.remove ? path : `${path}.${params.id.slice(0, 8)}.part`;
  const writeOptions = {
    messageIndex: options.messageIndex,
    descriptor: options.descriptor,
    asciiColumn: options.asciiColumn,
    asciiFile: options.asciiFile,
    dataWidth: DEFAULT_DATA_WIDTH,
    convertId: options.idCcsid === undefined ? undefined : ebcdicIdToAscii(options.idCcsid),
  };

  let file: number | undefined;
  /** End of what has been written, and of the part that stays if the unit of work is undone. */
  let size = 0;
  let safeSize = 0;
  const progress: DumpProgress = { messages: 0, unconverted: 0, end: false };
  let safe = { messages: 0, unconverted: 0 };
  /** While a call runs that takes messages off the queue for good. */
  let removing = false;

  const write = (text: string): void => {
    const bytes = Buffer.from(text, 'latin1');
    onFile(WRITE_FAILED, () => {
      for (let at = 0; at < bytes.length; ) at += writeSync(file ?? -1, bytes, at, bytes.length - at, size + at);
    });
    size += bytes.length;
  };
  const markSafe = (): void => {
    safeSize = size;
    safe = { messages: progress.messages, unconverted: progress.unconverted };
  };
  const commit = (): void => {
    if (progress.messages === safe.messages) return;
    onFile(WRITE_FAILED, () => fsyncSync(file ?? -1)); // the messages must be on disk before they leave the queue
    removing = true;
    session.commit();
    removing = false;
    markSafe();
  };

  /** Ends the job: `complete`, or with what is certain so far. */
  function finish(complete: boolean, error?: MqError, keepAll = false): DumpProgress {
    let failure = error;
    let warning: string | undefined;
    const pending = progress.messages - safe.messages;
    if (keepAll && pending > 0) warning = `The last ${pending} message(s) in the file may still be on the queue.`;
    else if (!complete) Object.assign(progress, safe);
    session.close();
    const keep = complete || (options.remove && progress.messages > 0);
    if (!keep) Object.assign(progress, { messages: 0, unconverted: 0 });
    if (file !== undefined) {
      const open = file;
      file = undefined;
      try {
        if (keep && !complete && !keepAll) ftruncateSync(open, safeSize);
        if (keep) fsyncSync(open);
      } catch (e) {
        failure ??= fileProblem(WRITE_FAILED, e);
      }
      try {
        closeSync(open);
        if (!keep) rmSync(target, { force: true });
        else if (target !== path && !failure) renameSync(target, path);
      } catch (e) {
        failure ??= fileProblem('The dump file could not be saved', e);
      }
    }
    Object.assign(progress, { end: true, ...(failure ? { error: failure } : {}), ...(warning ? { warning } : {}) });
    return { ...progress };
  }

  function next(): boolean {
    const message = session.read();
    if (!message) return false;
    const start = size;
    writeDumpMessage(message, progress.messages + 1, writeOptions, write);
    progress.messages++;
    if (!message.converted) progress.unconverted++;
    removing = options.remove && !transactional;
    const gone = options.remove && !session.remove();
    removing = false;
    if (gone) {
      // Another program took it, so it must not come back with this file.
      size = start;
      onFile(WRITE_FAILED, () => ftruncateSync(file ?? -1, start));
      progress.messages--;
      if (!message.converted) progress.unconverted--;
    }
    if (!transactional) markSafe();
    else if (progress.messages - safe.messages >= (options.transactionSize ?? 1)) commit();
    return true;
  }

  return {
    step: () => {
      if (progress.end) return { ...progress };
      try {
        if (file === undefined) {
          file = onFile('The dump file could not be created', () => openSync(target, options.remove ? 'w' : 'wx'));
          if (options.header) write(dumpHeader(params.queueManager, params.queue, new Date()));
          safeSize = size;
        }
        const until = performance.now() + STEP_MS;
        while (performance.now() < until) {
          if (next()) continue;
          if (transactional) commit();
          return finish(true);
        }
        return { ...progress };
      } catch (e) {
        const error = toError(e);
        return finish(false, error, removing && isUncertain(error));
      }
    },
    stop: () => (progress.end ? { ...progress } : finish(false)),
  };
}

/** The messages of a file. Yields undefined after each piece without a complete message, so a step can end there. */
function* readMessages(file: number, idCcsid: number | undefined): Generator<RawMessage | undefined, void> {
  const reader = new DumpReader({ convertId: idCcsid === undefined ? undefined : asciiIdToEbcdic(idCcsid) });
  const buffer = Buffer.alloc(READ_BYTES);
  for (;;) {
    const length = onFile('The dump file could not be read', () => readSync(file, buffer, 0, buffer.length, null));
    if (length === 0) break;
    yield* reader.push(buffer.toString('latin1', 0, length));
    yield undefined;
  }
  yield* reader.end();
}

/** Loads a file, or only checks it when there is no session (DMP-040). */
export function createLoad(params: { path: string; session?: LoadSession; options?: LoadOptions; toError: ToError }): DumpJob {
  const { session, options, toError } = params;
  const transactionSize = options?.transactionSize;
  let file: number | undefined;
  let messages: Generator<RawMessage | undefined, void> | undefined;
  let safe = 0;
  const progress: DumpProgress = { messages: 0, unconverted: 0, end: false };

  const commit = (): void => {
    if (progress.messages > safe) session?.commit();
    safe = progress.messages;
  };

  function finish(complete: boolean, error?: MqError, attempted = 0): DumpProgress {
    const pending = progress.messages - safe;
    let warning: string | undefined;
    if (session && !complete) {
      progress.messages = safe;
      if (error && isUncertain(error)) {
        // Without transactions only the message being put is in doubt; otherwise only an interrupted commit is.
        const doubtful = transactionSize === undefined ? attempted : attempted === 0 ? pending : 0;
        if (doubtful > 0) warning = `${doubtful} more message(s) may be on the queue as well.`;
      } else if (attempted > 0) {
        warning = `The problem is with message ${safe + pending + 1} of the file.`;
      }
    }
    session?.close();
    try {
      if (file !== undefined) closeSync(file);
    } catch {
      // It was only read.
    }
    file = undefined;
    Object.assign(progress, { end: true, ...(error ? { error } : {}), ...(warning ? { warning } : {}) });
    return { ...progress };
  }

  return {
    step: () => {
      if (progress.end) return { ...progress };
      let attempted = 0;
      try {
        if (!messages) {
          file = onFile('The dump file could not be opened', () => openSync(params.path, 'r'));
          messages = readMessages(file, options?.idCcsid);
        }
        const until = performance.now() + STEP_MS;
        while (performance.now() < until) {
          const next = messages.next();
          if (next.done) {
            commit();
            return finish(true);
          }
          if (!next.value) continue;
          attempted = 1;
          session?.put(next.value);
          attempted = 0;
          progress.messages++;
          if (transactionSize === undefined) safe = progress.messages;
          else if (progress.messages - safe >= transactionSize) commit();
        }
        return { ...progress };
      } catch (e) {
        return finish(false, e instanceof DumpFormatError ? { message: e.message, details: {} } : toError(e), attempted);
      }
    },
    stop: () => (progress.end ? { ...progress } : finish(false)),
  };
}
