/** What the app reads from its website: the list of published versions (ARC-042), made by the Website workflow. */
import { net } from 'electron';
import { VersionsFileSchema } from '../shared/schemas.ts';
import type { Result } from '../shared/types.ts';
import { WEBSITE } from '../shared/website.ts';
import { fail } from './result.ts';

/** Another address is for the tests. It can do no harm: only versions are taken from it, and no address. */
const VERSIONS_FILE = process.env['MQX_VERSIONS_URL'] ?? `${WEBSITE}/versions.json`;
const TIMEOUT_MS = 20_000;

export async function readVersions(): Promise<Result<string[]>> {
  let response: Response;
  try {
    // Through the proxy of the system. The usual headers would tell the version of the app, the system and its language.
    response = await net.fetch(VERSIONS_FILE, { credentials: 'omit', cache: 'no-store', headers: { 'User-Agent': 'MQ Explorer Plus 2', 'Accept-Language': 'en' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    return { ok: false, error: { message: 'The website did not answer. Is this computer connected to the internet?', details: { Reason: e instanceof Error ? e.message : String(e) } } };
  }
  const file = VersionsFileSchema.safeParse(response.ok ? await response.json().catch(() => undefined) : undefined);
  return file.success ? { ok: true, value: file.data.versions } : fail(`The website did not give a list of versions (HTTP status ${response.status}).`);
}
