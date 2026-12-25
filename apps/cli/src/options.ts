/** Options of the commands: how they are described, read and checked (CLI-002, CLI-003). */
import { parseArgs } from 'node:util';
import { UsageError } from './errors.ts';

export interface Option {
  /** What the value is, for the help. Without it the option is a switch. */
  value?: string;
  help: string;
  /** Can be given several times; its variable has one value per line. */
  multiple?: boolean;
  /** Never read from the environment: whoever allows more to be lost says so each time (CLI-016). */
  typedOnly?: boolean;
}
export type Options = Readonly<Record<string, Option>>;

/** A list, for an option that can be repeated, has texts only: parseArgs just does not say so. */
type Value = string | boolean | readonly (string | boolean)[];
type Given = Readonly<Record<string, Value | undefined>>;
export type Environment = Readonly<Record<string, string | undefined>>;

/** Each option can also come from the environment: `--tls-cipher` from `MQX_TLS_CIPHER` (CLI-016). */
export const variableOf = (name: string): string => `MQX_${name.toUpperCase().replaceAll('-', '_')}`;

/** Values of the options that were given, on the command line or in the environment. */
export class Values {
  constructor(
    private readonly typed: Given,
    private readonly environment: Given = {},
  ) {}

  private value(name: string): Value | undefined {
    return this.typed[name] ?? this.environment[name];
  }

  isTyped(name: string): boolean {
    return this.typed[name] !== undefined;
  }

  /** What to call it in a message: where the user finds the value. */
  label(name: string): string {
    return this.isTyped(name) ? `--${name}` : variableOf(name);
  }

  text(name: string): string | undefined {
    const v = this.value(name);
    return typeof v === 'string' ? v : undefined;
  }

  /** Of an option that can be repeated. */
  list(name: string): readonly string[] {
    const v = this.value(name);
    return Array.isArray(v) ? v.map(String) : [];
  }

  /** A value that says nothing is a mistake, for example of a variable in a script that is not set. */
  filled(name: string): string | undefined {
    const v = this.text(name);
    if (v?.trim() === '') throw new UsageError(`${this.label(name)} is empty`);
    return v;
  }

  has(name: string): boolean {
    return this.value(name) !== undefined;
  }

  is(name: string): boolean {
    return this.value(name) === true;
  }

  number(name: string, min: number, max: number): number | undefined {
    const text = this.text(name);
    if (text === undefined) return undefined;
    const n = /^\d+$/u.test(text) ? Number(text) : NaN;
    if (!(n >= min && n <= max)) throw new UsageError(`${this.label(name)} must be a whole number from ${min} to ${max}`);
    return n;
  }

  /** One of a few words. */
  choice<T extends string>(name: string, choices: readonly T[]): T | undefined {
    const text = this.text(name);
    if (text === undefined) return undefined;
    const found = choices.find((c) => c === text.toLowerCase());
    if (!found) throw new UsageError(`${this.label(name)} must be one of: ${choices.join(', ')}`);
    return found;
  }
}

/** An empty variable counts as one that is not set, as build servers often make them. */
function readSwitch(variable: string, text: string): boolean | undefined {
  if (/^(1|true|yes)$/iu.test(text)) return true;
  if (/^(0|false|no)$/iu.test(text)) return undefined;
  throw new UsageError(`${variable} must be true or false`);
}

export function readEnvironment(env: Environment, options: Options): Given {
  return Object.fromEntries(
    Object.entries(options).flatMap(([name, o]) => {
      const variable = variableOf(name);
      const text = env[variable];
      if (text === undefined || text === '' || o.typedOnly) return [];
      return [[name, o.value === undefined ? readSwitch(variable, text) : o.multiple ? text.split(/\r?\n/u).filter((line) => line !== '') : text]];
    }),
  );
}

/**
 * Options that exclude each other: when one of a pair is on the command line, the other one of the environment does
 * not count.
 */
export type Exclusive = readonly (readonly [string, readonly string[]])[];

function withoutExcluded(environment: Given, typed: Given, exclusive: Exclusive): Given {
  const out = new Set(exclusive.flatMap(([one, others]) => [...(typed[one] === undefined ? [] : others), ...(others.some((o) => typed[o] !== undefined) ? [one] : [])]));
  return Object.fromEntries(Object.entries(environment).filter(([name]) => !out.has(name)));
}

export function readOptions(args: readonly string[], options: Options, env: Environment = {}, exclusive: Exclusive = []): { values: Values; names: string[] } {
  try {
    const { values, positionals } = parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      options: Object.fromEntries(Object.entries(options).map(([name, o]) => [name, { type: o.value === undefined ? ('boolean' as const) : ('string' as const), multiple: o.multiple === true }])),
    });
    return { values: new Values(values, withoutExcluded(readEnvironment(env, options), values, exclusive)), names: positionals };
  } catch (e) {
    if (e instanceof TypeError) throw new UsageError(e.message.split('\n')[0]);
    throw e;
  }
}
