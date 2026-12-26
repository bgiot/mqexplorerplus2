/**
 * Starts here. Checks the command, then runs it in a second process: the MQ library is found through the environment,
 * which must be right before a process starts (CLI-004, ARC-025).
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bundledClientFolder, mqDataFolder, resolveLocalInstallation, resolveRemoteClient, systemProbe, workerEnvironment } from '@mqx/engine';
import { readCommandLine, wantsJson } from './command-line.ts';
import type { Connection } from './connection.ts';
import { CommandError, EXIT, failure, UsageError } from './errors.ts';
import { Output } from './output.ts';
import { sinkOf } from './terminal.ts';
import { version } from './version.ts';

const args = process.argv.slice(2);
const stdout = sinkOf(process.stdout);
const out = new Output(wantsJson(args, process.env), stdout, sinkOf(process.stderr));

/** Next to the program, or in the working copy during development. */
function bundledRoot(): string | undefined {
  const folder = bundledClientFolder(process.platform, process.arch);
  if (!folder) return undefined;
  return [join(import.meta.dirname, '../mq-client', folder), join(import.meta.dirname, '../../desktop/resources/mq-client', folder)].find((root) => existsSync(root));
}

let ownDataFolder: string | undefined;

function environment({ params, client }: Connection): Record<string, string> {
  const probe = systemProbe(bundledRoot());
  const location = params.kind === 'local' ? resolveLocalInstallation(probe) : resolveRemoteClient(client, probe);
  if (!location) throw failure(params.kind === 'local' ? 'No IBM MQ installation with queue managers was found on this computer' : 'IBM MQ client not found. Install one, or give its folder with --mq-client', EXIT.noConnection);
  ownDataFolder = mqDataFolder(location, process.platform, process.env, () => mkdtempSync(join(tmpdir(), 'mqx-')));
  return workerEnvironment(location, process.platform, process.env, ownDataFolder);
}

/** On Windows a file may stay in use for a moment. What cannot be removed is no reason to fail. */
function removeOwnDataFolder(): void {
  if (ownDataFolder === undefined) return;
  try {
    rmSync(ownDataFolder, { recursive: true, force: true, maxRetries: 5 });
  } catch {
    // It is in the folder for temporary files.
  }
}

/** Returns the exit code. */
function runElsewhere(connection: Connection | undefined): Promise<number> {
  const child = spawn(process.execPath, [join(import.meta.dirname, 'run.js'), ...args], { env: connection ? environment(connection) : process.env, stdio: ['inherit', 'inherit', 'inherit', 'ipc'], windowsHide: true });
  let timer: NodeJS.Timeout | undefined;
  let connected = false;
  let late = false;
  let stops = 0;
  child.on('message', (message) => {
    clearTimeout(timer);
    if (message === 'connected') connected = true;
    // A hidden question comes first, and takes as long as the user needs.
    if (message === 'connecting' && connection) {
      timer = setTimeout(() => {
        late = true;
        child.kill('SIGKILL');
      }, connection.timeoutSeconds * 1000);
    }
  });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    // Once connected it may have a file to clean up, so it is asked to stop: on Windows every signal would end it at
    // once. A second time, or while it waits for MQ, it is just ended.
    process.on(signal, () => {
      if (connected && stops++ === 0) child.disconnect();
      else child.kill('SIGKILL');
    });
  }
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      if (late && connection) reject(failure(`The queue manager did not answer within ${connection.timeoutSeconds} seconds`, EXIT.noConnection));
      else if (signal) resolve(EXIT.interrupted);
      else resolve(code ?? EXIT.failed);
    });
  });
}

try {
  const request = readCommandLine(args, version, process.env, process.stdin.isTTY);
  if (request.kind === 'text') await stdout.write(request.text);
  else process.exitCode = await runElsewhere(request.connection);
} catch (e) {
  if (e instanceof UsageError) {
    await out.error({ message: e.message, details: {} });
    process.exitCode = EXIT.usage;
  } else {
    const error = e instanceof CommandError ? e : failure(e instanceof Error ? e.message : String(e));
    await out.error(error.error);
    process.exitCode = error.exitCode;
  }
} finally {
  removeOwnDataFolder();
}
