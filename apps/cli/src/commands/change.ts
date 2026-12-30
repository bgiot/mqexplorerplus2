/** What the commands that change something have in common (CLI-040, CLI-041, CLI-046). */
import { CommandError, EXIT, failure, toCommandError } from '../errors.ts';
import type { Options, Values } from '../options.ts';
import { plainLines } from '../output.ts';
import type { Context } from './command.ts';

export const dryRunOption = { 'dry-run': { help: 'Tell what would be done, and change nothing' } } as const satisfies Options;
export const askOptions = { ...dryRunOption, yes: { help: 'Go on without asking, for scripts', typedOnly: true } } as const satisfies Options;

export interface Plan {
  /** Such as `delete 3 message(s) from Q`. */
  what: string;
  /** What to know before agreeing. */
  notes?: readonly string[];
  /** With `--dry-run --json`. */
  json: object;
  /** More lines for a dry run. */
  details?: () => string;
  /** Whether it needs a yes. */
  asks: boolean;
}

/** Whether to go on. A dry run ends here; a no is an error, so that a script does not go on either. */
export async function agree(context: Context, values: Values, plan: Plan): Promise<boolean> {
  const notes = plan.notes ?? [];
  if (values.is('dry-run')) {
    const lines = () => plainLines([`Would ${plan.what}. Nothing was changed.`, ...notes, ...(plan.details ? [plan.details()] : [])].join('\n').trimEnd());
    await context.out.object({ dryRun: true, ...plan.json, ...(notes.length > 0 ? { notes } : {}) }, lines);
    return false;
  }
  if (!plan.asks || values.is('yes')) return true;
  if (await context.ask(plainLines([...notes, `Going to ${plan.what} on ${context.qm.info.name}. Go on?`].join('\n')))) return true;
  throw failure('Nothing was changed');
}

/** Runs work that counts what it did, and adds the number to an error (CLI-046). */
export async function counting(label: string, work: (add: (n: number) => void) => Promise<void>): Promise<number> {
  let count = 0;
  try {
    await work((n) => (count += n));
  } catch (e) {
    const { error, exitCode } = toCommandError(e);
    throw new CommandError({ ...error, details: { ...error.details, [label]: String(count) } }, exitCode);
  }
  return count;
}

/** Messages that are put or deleted one by one: an error of the queue manager says how many of this group were done. */
export async function doSome<T>(label: 'Put' | 'Deleted', work: Promise<T>, add: (n: number) => void): Promise<T> {
  try {
    return await work;
  } catch (e) {
    const inner = typeof e === 'object' && e !== null && 'error' in e ? (e.error as { details?: Record<string, string> }) : undefined;
    add(Number(inner?.details?.[label] ?? 0));
    throw e;
  }
}

export const isLost = (e: CommandError): boolean => e.exitCode === EXIT.noConnection || e.exitCode === EXIT.interrupted;
