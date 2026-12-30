import type { QueueManagerConnection } from '@mqx/mq-core';
import { UsageError } from '../errors.ts';
import type { Exclusive, Options, Values } from '../options.ts';
import type { Output } from '../output.ts';

export interface Context {
  qm: QueueManagerConnection;
  out: Output;
  /** Between two steps of long work: throws when the user wants to stop. */
  pause(): Promise<void>;
  /** Waits for a yes at the terminal. */
  ask(question: string): Promise<boolean>;
}

export interface Command {
  summary: string;
  /** Names after the command, for the help. */
  names?: string;
  options: Options;
  exclusive?: Exclusive;
  /** Works without a queue manager: `qm` must not be used. */
  offline?: boolean;
  /** Whether it asks before it goes on (CLI-040). Such a command has the option `yes`. */
  asks?(values: Values): boolean;
  /** Checks everything, without a connection (CLI-003), and returns what is to be done with one. */
  prepare(values: Values, names: readonly string[]): (context: Context) => Promise<void>;
}

/** Longer names would be cut off, and could then be those of another object. MQ ignores spaces at the end. */
export const MAX_LENGTH = { queue: 48, channel: 20, listener: 48 } as const;
export type ObjectType = keyof typeof MAX_LENGTH;

export function checkName(type: ObjectType, typed: string): string {
  const name = typed.trim();
  if (name === '' || name.length > MAX_LENGTH[type]) throw new UsageError(`The name of a ${type} has 1 to ${MAX_LENGTH[type]} characters`);
  return name;
}

/** Exactly these names, such as `queue` and `message ID`. */
export function exactNames(names: readonly string[], ...wanted: readonly string[]): string[] {
  const missing = wanted[names.length];
  if (missing !== undefined) throw new UsageError(`The ${missing} is missing`);
  if (names.length > wanted.length) throw new UsageError(wanted.length === 0 ? 'This command takes no names' : `This command takes only: ${wanted.join(', ')}`);
  return [...names];
}
