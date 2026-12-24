/**
 * Which files with code in them the app may load (ARC-014): only those the user chose in a native dialog, or used before.
 * The page cannot make the app load another one. Plain TypeScript, so it is unit-tested without Electron.
 */
import { isRemote } from '../shared/recent.ts';
import type { ClientChoice, RecentConnection } from '../shared/types.ts';

export class Trust {
  private readonly clientFolders = new Set<string>();
  private readonly exits = new Set<string>();
  /** Picked or confirmed: a CCDT can name exit libraries too. */
  private readonly ccdts = new Set<string>();

  constructor(private readonly recentConnections: () => readonly RecentConnection[]) {}

  addClientFolder(path: string): void {
    this.clientFolders.add(path);
  }

  addExit(path: string): void {
    this.exits.add(path);
  }

  addCcdt(url: string): void {
    this.ccdts.add(url);
  }

  mayUseClient(choice: ClientChoice, current: ClientChoice): boolean {
    return choice.mode !== 'custom' || this.clientFolders.has(choice.path) || (current.mode === 'custom' && current.path === choice.path);
  }

  mayUseCcdt(url: string): boolean {
    return this.ccdts.has(url) || this.recentConnections().some((r) => isRemote(r) && r.ccdtUrl === url);
  }

  /** A name without a folder is one of the MQ installation, found on its exit path. */
  mayLoadExit(name: string): boolean {
    const library = name.replace(/\([^()]*\)$/u, '');
    if (!/[\\/]/u.test(library) || this.exits.has(library)) return true;
    return this.recentConnections().some((r) => isRemote(r) && r.ccdtUrl === undefined && r.securityExit?.name === name);
  }
}
