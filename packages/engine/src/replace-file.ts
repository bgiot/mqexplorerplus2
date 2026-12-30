import { randomUUID } from 'node:crypto';
import { realpath, rename, rm, stat, writeFile } from 'node:fs/promises';

/** Writes a file. One that exists is only replaced by a complete one, so a full disk does not cost the old one. */
export async function replaceFile(path: string, data: string | Uint8Array): Promise<void> {
  const old = await stat(path).catch(() => undefined);
  if (old && !old.isFile()) return writeFile(path, data); // such as /dev/stdout
  const target = old ? await realpath(path) : path; // a link stays a link
  const part = `${target}.${randomUUID().slice(0, 8)}.part`;
  try {
    await writeFile(part, data, { flag: 'wx', ...(old ? { mode: old.mode } : {}) });
    await rename(part, target);
  } catch (e) {
    await rm(part, { force: true }).catch(() => undefined); // the first error says what went wrong
    throw e;
  }
}
