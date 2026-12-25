/** The standard streams. */
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import type { Sink } from './output.ts';

export function sinkOf(stream: NodeJS.WriteStream): Sink {
  // For example `mqx … | head`: nobody reads on, which is not a problem.
  stream.on('error', (e: NodeJS.ErrnoException) => process.exit(e.code === 'EPIPE' ? 0 : 1));
  return {
    terminal: stream.isTTY === true,
    async write(text) {
      if (!stream.write(text)) await once(stream, 'drain');
    },
  };
}

/** Asks without showing what is typed. */
export function askHidden(question: string): Promise<string> {
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const lines = createInterface({ input: process.stdin, output: silent, terminal: true }); // from here on the terminal shows nothing
  return new Promise((resolve, reject) => {
    lines.on('SIGINT', () => process.exit(130));
    lines.on('close', () => resolve('')); // Ctrl+D
    lines.on('error', reject);
    process.stderr.write(question);
    lines.question('', (answer) => {
      resolve(answer);
      lines.close();
      process.stderr.write('\n');
    });
  });
}

/** Ctrl+C and Ctrl+D are a no. */
export function askYes(question: string): Promise<boolean> {
  const lines = createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => {
    lines.on('SIGINT', () => lines.close());
    lines.on('close', () => resolve(false));
    lines.question(`${question} [y/N] `, (answer) => {
      resolve(/^\s*y(?:es)?\s*$/iu.test(answer));
      lines.close();
    });
  });
}
