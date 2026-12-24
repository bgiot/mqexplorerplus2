/** Answers of the IPC handlers. */
import type { Result } from '../shared/types.ts';

export const fail = (message: string): Result<never> => ({ ok: false, error: { message, details: {} } });
export const done: Result<null> = { ok: true, value: null };

export function fileError(message: string, e: unknown): Result<never> {
  console.error(message, e instanceof Error ? e.message : e);
  const code = e instanceof Error && 'code' in e ? ` (${String(e.code)})` : '';
  return fail(message + code);
}
