/**
 * CSV files being written (MSG-045). The page asks for a file, sends the messages in chunks, then finishes. The
 * path comes from the native dialog and stays in main: the page only gets an id and the file name.
 */
import { randomUUID } from 'node:crypto';
import { open, rename, rm, type FileHandle } from 'node:fs/promises';
import { basename } from 'node:path';

interface CsvExport {
  path: string;
  /** Written next to the destination, so an existing file is only replaced by a complete one. */
  part: string;
  file: FileHandle;
  includeHex: boolean;
}

export class CsvExports {
  private readonly open = new Map<string, CsvExport>();

  async start(path: string, includeHex: boolean, header: string): Promise<{ exportId: string; name: string }> {
    const exportId = randomUUID();
    const part = `${path}.${exportId.slice(0, 8)}.part`;
    const file = await open(part, 'wx');
    this.open.set(exportId, { path, part, file, includeHex });
    try {
      await file.appendFile(header); // not `write`, which may write only a part
    } catch (e) {
      await this.finish(exportId, false).catch(() => undefined); // the first error says what went wrong
      throw e;
    }
    return { exportId, name: basename(path) };
  }

  includesHex(exportId: string): boolean | undefined {
    return this.open.get(exportId)?.includeHex;
  }

  async append(exportId: string, text: string): Promise<void> {
    const e = this.open.get(exportId);
    if (!e) throw new Error('This export has ended');
    await e.file.appendFile(text);
  }

  /** Puts the file in place, or removes what was written, also when that fails. Returns the path of a file that was saved. */
  async finish(exportId: string, save: boolean): Promise<string | undefined> {
    const e = this.open.get(exportId);
    if (!e) return undefined;
    this.open.delete(exportId);
    let saved = false;
    try {
      await e.file.close();
      if (!save) return undefined;
      await rename(e.part, e.path); // fails on Windows while another program has the old file open
      saved = true;
      return e.path;
    } finally {
      // It holds message bodies, so it must not stay behind. A problem here must not hide an earlier one.
      if (!saved) await rm(e.part, { force: true }).catch((problem: unknown) => console.error('Removing an unfinished export failed', problem instanceof Error ? problem.message : problem));
    }
  }

  async abandonAll(): Promise<void> {
    await Promise.allSettled([...this.open.keys()].map((id) => this.finish(id, false)));
  }
}
