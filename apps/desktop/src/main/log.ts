/**
 * Daily log files (NFR-030), in the layout of v1: `date::user::LEVEL::message`.
 * Everything the app writes to the console goes there as well. Passwords and message bodies are never logged (NFR-021).
 */
import { appendFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { format } from 'node:util';

export type Level = 'INFO' | 'WARN' | 'ERROR';

const KEEP_DAYS = 30;
const FILE = /^\d{4}-\d\d-\d\d\.log$/u;

const pad = (n: number, width = 2) => String(n).padStart(width, '0');
const day = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const time = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;

export class LogFiles {
  private lastDay = '';

  constructor(
    readonly folder: string,
    private readonly user: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Never throws: a full disk must not stop the app. */
  write(level: Level, message: string): void {
    const now = this.now();
    try {
      if (day(now) !== this.lastDay) this.startDay(now);
      // Lines that follow the first are indented, so nobody can pass text off as another entry.
      const text = message.trimEnd().replaceAll(/\r?\n|\r/gu, '\n    ');
      appendFileSync(join(this.folder, `${this.lastDay}.log`), `${this.lastDay} ${time(now)}::${this.user}::${level}::${text}\n`, { mode: 0o600 });
    } catch {
      // There is nowhere left to report it.
    }
  }

  private startDay(now: Date): void {
    mkdirSync(this.folder, { recursive: true });
    this.lastDay = day(now);
    const oldest = day(new Date(now.getFullYear(), now.getMonth(), now.getDate() - KEEP_DAYS));
    for (const name of readdirSync(this.folder)) if (FILE.test(name) && name < oldest) rmSync(join(this.folder, name), { force: true });
  }
}

/** Sends a copy of console output to the log files. */
export function logConsole(log: LogFiles): void {
  for (const [method, level] of [
    ['info', 'INFO'],
    ['warn', 'WARN'],
    ['error', 'ERROR'],
  ] as const) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]) => {
      original(...args);
      log.write(level, format(...args));
    };
  }
}
