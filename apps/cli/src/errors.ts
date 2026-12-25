/** Ways a command can fail, and their exit codes (CLI-022). */
import { formatMqError, isMqError, MQRC, type MqError } from '@mqx/mq-core';

export const EXIT = { ok: 0, failed: 1, usage: 2, notAuthorized: 3, notFound: 4, noConnection: 5, interrupted: 130 } as const;

/** The command line is wrong: nothing was done. */
export class UsageError extends Error {}

export class CommandError extends Error {
  constructor(
    readonly error: MqError,
    readonly exitCode: number = exitCodeOf(error),
  ) {
    super(error.message);
  }

  /** On one line, with what it is about. */
  describe(): string {
    return [formatMqError(this.error), ...Object.entries(this.error.details).filter(([k]) => k !== 'Connection').map(([k, v]) => `${k}: ${v}`)].join(', ');
  }
}

export const failure = (message: string, exitCode: number = EXIT.failed, details: Record<string, string> = {}): CommandError => new CommandError({ message, details }, exitCode);
export const notFound = (what: string, name: string): CommandError => failure(`${what} ${name} does not exist`, EXIT.notFound);

export function exitCodeOf(error: MqError): number {
  if (error.reasonCode === MQRC.NOT_AUTHORIZED) return EXIT.notAuthorized;
  if (error.reasonCode === MQRC.UNKNOWN_OBJECT_NAME) return EXIT.notFound;
  if (error.reasonCode === MQRC.CONNECTION_BROKEN || error.reasonCode === MQRC.HCONN_ERROR) return EXIT.noConnection;
  return EXIT.failed;
}

/** Anything thrown by a command. An MqOperationError carries its error, without a need to load the MQ library here. */
export function toCommandError(e: unknown, connecting = false): CommandError {
  if (e instanceof CommandError) return e;
  const inner = typeof e === 'object' && e !== null && 'error' in e ? e.error : undefined;
  const error: MqError = isMqError(inner) ? inner : { message: e instanceof Error ? e.message : String(e), details: {} };
  const code = exitCodeOf(error);
  return new CommandError(error, connecting && code !== EXIT.notAuthorized ? EXIT.noConnection : code);
}
