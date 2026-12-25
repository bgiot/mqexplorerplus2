/** The second process: makes the connection and does the work. Started by mqx.ts only. */
import { setImmediate } from 'node:timers/promises';
import type { QueueManagerConnection } from '@mqx/mq-core';
import type * as MqIbmModule from '@mqx/mq-ibm';
import { readCommandLine } from './command-line.ts';
import { readPasswordFile, withPasswords, type Connection } from './connection.ts';
import { EXIT, failure, toCommandError, UsageError } from './errors.ts';
import { Output } from './output.ts';
import { askHidden, askYes, sinkOf } from './terminal.ts';
import { version } from './version.ts';

const tell = (message: string): Promise<void> => new Promise((resolve) => (process.send ? process.send(message, () => resolve()) : resolve()));

const request = readCommandLine(process.argv.slice(2), version, process.env, process.stdin.isTTY);
if (request.kind !== 'command') process.exit(EXIT.usage);
const { connection, values, run } = request;
const out = new Output(request.json, sinkOf(process.stdout), sinkOf(process.stderr));

let stopped = false;
let qm: QueueManagerConnection | undefined;

async function connect({ params: given, avoidPcf }: Connection): Promise<QueueManagerConnection> {
  const params = await withPasswords(given, values, { read: readPasswordFile, ask: process.stdin.isTTY ? askHidden : undefined });
  await tell('connecting');
  let library: typeof MqIbmModule;
  try {
    library = await import('@mqx/mq-ibm');
  } catch (e) {
    throw failure(`IBM MQ client libraries could not be loaded: ${e instanceof Error ? e.message : String(e)}`, EXIT.noConnection);
  }
  const connected = await library.IbmQueueManagerConnection.connect(params, { avoidPcf, applicationName: 'mqx' });
  const stop = () => (stopped = true);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, stop);
  process.on('disconnect', stop); // the first process is gone
  process.channel?.unref();
  await tell('connected');
  return connected;
}

try {
  if (connection) qm = await connect(connection);
  await run({
    get qm() {
      if (!qm) throw new Error('This command has no connection');
      return qm;
    },
    out,
    ask: askYes,
    pause: async () => {
      await setImmediate(); // signals arrive only when nothing else runs
      if (stopped) throw failure('Stopped', EXIT.interrupted);
    },
  });
} catch (e) {
  const error = toCommandError(e, connection !== undefined && qm === undefined);
  await out.error(error.error);
  process.exitCode = e instanceof UsageError ? EXIT.usage : error.exitCode;
} finally {
  await qm?.disconnect().catch(() => undefined); // the work is done, or its error was told
}
if (process.connected) process.disconnect();
