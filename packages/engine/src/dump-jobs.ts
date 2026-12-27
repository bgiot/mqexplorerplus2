/**
 * Creating, checking and loading dump files (spec 06). A job works in short steps, so the page can show progress and
 * stop, and other requests of the connection get their turn. File access is synchronous like the MQ calls here.
 */
import { closeSync, fsyncSync, ftruncateSync, openSync, readSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { basename } from 'node:path';
import { DEFAULT_DATA_WIDTH, asciiIdToEbcdic, dumpHeader, DumpFormatError, DumpReader, ebcdicIdToAscii, writeDumpMessage } from '@mqx/dump';
import { isReconnectReason, type DumpProgress, type LoadOptions, type LoadSession, type MqError, type RawMessage, type UnloadOptions, type UnloadSession } from '@mqx/mq-core';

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
  const besides = (kind: string): string => `${path}.${params.id.slice(0, 8)}.${kind}`;
  const part = besides('part');
  /** The file this one replaces, kept until the first message has left the queue for good. */
  let previous: string | undefined;
  /** The file has its final name. */
  let inPlace = false;
  const writeOptions = {
    messageIndex: options.messageIndex,
    descriptor: options.descriptor,
    asciiColumn: options.asciiColumn,
    asciiFile: options.asciiFile,
    dataWidth: DEFAULT_DATA_WIDTH,
    convertId: options.idCcsid === undefined ? undefined : ebcdicIdToAscii(options.idCcsid),
  };

  let file: number | undefined;
  let created = false;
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
  /** Whether there is a file to replace. A folder, for example, must stay as it is. */
  const hasPrevious = (): boolean => {
    const found = statSync(path, { throwIfNoEntry: false });
    if (found && !found.isFile()) throw new Error('not a file');
    return found !== undefined;
  };
  /** Before the first message leaves the queue: from then on the file is the only copy, so it must have its final name. */
  const putInPlace = (): void => {
    if (inPlace) return;
    onFile('The dump file could not be saved', () => {
      // Closed for a moment: Windows may refuse to rename an open file.
      closeSync(file ?? -1);
      file = undefined;
      if (hasPrevious()) {
        renameSync(path, besides('old'));
        previous = besides('old');
      }
      renameSync(part, path);
      inPlace = true;
      file = openSync(path, 'r+');
    });
  };
  const markSafe = (): void => {
    safeSize = size;
    safe = { messages: progress.messages, unconverted: progress.unconverted };
  };
  const commit = (): void => {
    if (progress.messages === safe.messages) return;
    putInPlace();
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
    /** Of the messages in the file, some or all are no longer on the queue. */
    const onlyCopy = options.remove && progress.messages > 0;
    let keep = complete || onlyCopy;
    const attempt = (what: string, op: () => void): void => {
      try {
        op();
      } catch (e) {
        failure ??= fileProblem(what, e);
        if (!onlyCopy) keep = false; // the messages are still on the queue
      }
    };
    if (file !== undefined) {
      const open = file;
      file = undefined;
      attempt(WRITE_FAILED, () => {
        if (keep && !complete && !keepAll) ftruncateSync(open, safeSize);
        if (keep) fsyncSync(open);
      });
      attempt(WRITE_FAILED, () => closeSync(open));
    }
    if (keep && !inPlace) attempt('The dump file could not be saved', () => renameSync(part, path));
    // A part that stays holds message bodies, and nobody would know of it.
    if (created && !keep) attempt(`The unfinished file '${basename(inPlace ? path : part)}' could not be removed`, () => rmSync(inPlace ? path : part, { force: true }));
    if (previous !== undefined) {
      try {
        if (keep) rmSync(previous, { force: true });
        else renameSync(previous, path);
      } catch {
        warning = [warning, `The previous dump file is now called '${basename(previous)}'.`].filter(Boolean).join(' ');
      }
    }
    if (!keep) Object.assign(progress, { messages: 0, unconverted: 0 });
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
    if (options.remove && !transactional) putInPlace();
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
          file = onFile('The dump file could not be created', () => (hasPrevious(), openSync(part, 'wx')));
          created = true;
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
