/** Finds the command, checks its options and explains them (CLI-002, CLI-003). */
import type { Command, Context } from './commands/command.ts';
import { messageCommands } from './commands/messages.ts';
import { objectCommands } from './commands/objects.ts';
import { connectionOptions, exclusiveOptions, readConnection, type Connection } from './connection.ts';
import { UsageError } from './errors.ts';
import { readOptions, type Environment, type Options, type Values } from './options.ts';

export const commands: Readonly<Record<string, Command>> = { ...objectCommands, ...messageCommands };

const generalOptions = {
  json: { help: 'Results as JSON, for scripts' },
  help: { help: 'Explains the command' },
} as const satisfies Options;

export type Request =
  | { kind: 'text'; text: string }
  | { kind: 'command'; connection: Connection; values: Values; json: boolean; run: (context: Context) => Promise<void> };

const optionLines = (options: Options): string => {
  const names = Object.entries(options).map(([name, o]) => [`--${name}${o.value === undefined ? '' : ` <${o.value}>`}`, o.help] as const);
  const width = Math.max(...names.map(([name]) => name.length));
  return names.map(([name, help]) => `  ${name.padEnd(width)}  ${help}`).join('\n');
};

function commandLines(object?: string): string {
  const shown = Object.entries(commands).filter(([name]) => object === undefined || name.startsWith(`${object} `));
  const lines = shown.map(([name, c]) => [`${name}${c.names ? ` ${c.names}` : ''}`, c.summary] as const);
  const width = Math.max(...lines.map(([name]) => name.length));
  return lines.map(([name, summary]) => `  ${name.padEnd(width)}  ${summary}`).join('\n');
}

const VARIABLES = 'Each option can also be set in the environment: --qm as MQX_QM, --tls-cipher as MQX_TLS_CIPHER, --json as\nMQX_JSON=true. The command line goes first.';

const overview = (object?: string): string => `mqx: MQ Explorer Plus 2 on the command line

Usage: mqx <command> [names] <connection> [options]

Commands:
${commandLines(object)}

"mqx <command> --help" explains a command and its options.

Example:
  mqx queues list --qm QM1 --host localhost --channel DEV.ADMIN.SVRCONN --user admin --password-file secret.txt

${VARIABLES}

Exit codes: 0 done, 1 failed, 2 wrong command, 3 not authorised, 4 not found, 5 no connection
`;

const explain = (name: string, command: Command): string => `${command.summary}

Usage: mqx ${name}${command.names ? ` ${command.names}` : ''} <connection> [options]

Options:
${optionLines({ ...command.options, ...generalOptions })}

Connection:
${optionLines(connectionOptions)}

${VARIABLES}
`;

const isHelp = (word: string | undefined): boolean => word === '--help' || word === '-h' || word === 'help';

export function readCommandLine(args: readonly string[], version: string, env: Environment): Request {
  const [object, action, ...rest] = args;
  if (object === undefined || isHelp(object)) return { kind: 'text', text: overview() };
  if (object === '--version') return { kind: 'text', text: `${version}\n` };
  const known = Object.keys(commands).some((name) => name.startsWith(`${object} `));
  if (!known) throw new UsageError(object.startsWith('-') ? 'Start with the command, then its options' : `There is no command "${object}"`);
  if (action === undefined || isHelp(action)) return { kind: 'text', text: overview(object) };
  const name = `${object} ${action}`;
  const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
  if (!command) throw new UsageError(`There is no command "${name}"`);
  if (rest.includes('--help') || rest.includes('-h')) return { kind: 'text', text: explain(name, command) };
  const { values, names } = readOptions(rest, { ...connectionOptions, ...command.options, ...generalOptions }, env, exclusiveOptions);
  return { kind: 'command', connection: readConnection(values), values, json: values.is('json'), run: command.prepare(values, names) };
}

/** Also when the rest of the command line is wrong: a script that asked for JSON gets its error as JSON. */
export const wantsJson = (args: readonly string[], env: Environment): boolean => args.includes('--json') || /^(1|true|yes)$/iu.test(env['MQX_JSON'] ?? '');
