/**
 * Which IBM MQ C client each MQ worker loads (ARC-021, ARC-023, ARC-024, ARC-025).
 * Pure logic: the file system and environment come in through `ClientProbe`, so it is unit-tested on any OS.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { ClientChoice } from '@mqx/mq-core';

export type ClientSource = 'bundled' | 'installed' | 'custom';

export interface ClientLocation {
  source: ClientSource;
  /** Installation root (the folder holding bin64/ or lib64/). */
  root: string;
  /** Folder holding the MQ client library that `ibmmq` loads. */
  libDir: string;
}

export interface ClientProbe {
  platform: NodeJS.Platform;
  arch: string;
  env: Readonly<Record<string, string | undefined>>;
  /** Root of the client bundled with the app for this platform, if the build has one (ARC-041). */
  bundledRoot: string | undefined;
  exists(file: string): boolean;
}

/** This computer. */
export const systemProbe = (bundledRoot: string | undefined): ClientProbe => ({ platform: process.platform, arch: process.arch, env: process.env, bundledRoot, exists: existsSync });

/** `auto`, `installed` or a folder. */
export function readClientChoice(text: string): ClientChoice {
  if (text === 'auto' || text === 'installed') return { mode: text };
  return { mode: 'custom', path: text };
}

function pathFor(platform: NodeJS.Platform): path.PlatformPath {
  return platform === 'win32' ? path.win32 : path.posix;
}

/** Library folder and file `ibmmq` looks for (`mqm.dll` on Windows, `libmqm_r` elsewhere). */
function libraryOf(platform: NodeJS.Platform, root: string): { libDir: string; file: string } {
  const p = pathFor(platform);
  if (platform === 'win32') {
    const libDir = p.join(root, 'bin64');
    return { libDir, file: p.join(libDir, 'mqm.dll') };
  }
  const libDir = p.join(root, 'lib64');
  return { libDir, file: p.join(libDir, platform === 'darwin' ? 'libmqm_r.dylib' : 'libmqm_r.so') };
}

function locate(probe: ClientProbe, source: ClientSource, root: string): ClientLocation | undefined {
  const { libDir, file } = libraryOf(probe.platform, root);
  return probe.exists(file) ? { source, root, libDir } : undefined;
}

/** Installed MQ: `MQ_INSTALLATION_PATH`, then the platform's default folders (ARC-021 step 3). */
export function installedRoots(probe: ClientProbe): string[] {
  const roots: string[] = [];
  const fromEnv = probe.env['MQ_INSTALLATION_PATH'];
  if (fromEnv) roots.push(fromEnv);
  if (probe.platform === 'win32') roots.push('C:\\Program Files\\IBM\\MQ');
  else roots.push('/opt/mqm');
  return [...new Set(roots)];
}

function findInstalled(probe: ClientProbe): ClientLocation | undefined {
  for (const root of installedRoots(probe)) {
    const found = locate(probe, 'installed', root);
    if (found) return found;
  }
  return undefined;
}

/**
 * Client for remote connections (ARC-021):
 * 1. the settings choice (installed or custom path) when set;
 * 2. the bundled client (Windows x64, Linux x64);
 * 3. an installed client.
 * Returns undefined when none is usable: the app then shows "IBM MQ client not found".
 */
export function resolveRemoteClient(choice: ClientChoice, probe: ClientProbe): ClientLocation | undefined {
  switch (choice.mode) {
    case 'custom':
      return locate(probe, 'custom', choice.path);
    case 'installed':
      return findInstalled(probe);
    case 'auto':
      return (probe.bundledRoot ? locate(probe, 'bundled', probe.bundledRoot) : undefined) ?? findInstalled(probe);
  }
}

/**
 * Installation for local (bindings) connections: always an installed MQ with a queue manager,
 * never the bundled client (ARC-023, ARC-024). Undefined disables the local commands (CON-001).
 */
export function resolveLocalInstallation(probe: ClientProbe): ClientLocation | undefined {
  const p = pathFor(probe.platform);
  for (const root of installedRoots(probe)) {
    const found = locate(probe, 'installed', root);
    if (!found) continue;
    const serverCommand = probe.platform === 'win32' ? p.join(root, 'bin64', 'strmqm.exe') : p.join(root, 'bin', 'strmqm');
    if (probe.exists(serverCommand)) return found;
  }
  return undefined;
}

/** MQ command that prints only the version, for example 9.4.0.10. */
export function versionCommand(location: ClientLocation, platform: NodeJS.Platform): { file: string; args: string[] } {
  const file = platform === 'win32' ? path.win32.join(location.root, 'bin64', 'dspmqver.exe') : path.posix.join(location.root, 'bin', 'dspmqver');
  return { file, args: ['-b', '-f', '2'] };
}

/** The version in the output of that command. */
export const readVersion = (output: string): string | undefined => /^\s*(\d+(?:\.\d+){1,3})\s*$/mu.exec(output)?.[1];

/** MQ command that lists the queue managers of this computer. */
export function listCommand(location: ClientLocation, platform: NodeJS.Platform): { file: string; args: string[] } {
  const file = platform === 'win32' ? path.win32.join(location.root, 'bin64', 'dspmq.exe') : path.posix.join(location.root, 'bin', 'dspmq');
  return { file, args: ['-o', 'default', '-o', 'status'] };
}

/** From the output of that command, the queue manager to propose: the default one, else a running one, else the first (CON-003). */
export function preferredQueueManager(output: string): string | undefined {
  const lines = output.split(/\r?\n/u).filter((l) => /^\s*QMNAME\(/u.test(l));
  const line = lines.find((l) => /\bDEFAULT\(yes\)/iu.test(l)) ?? lines.find((l) => /\bSTATUS\(Running\b/iu.test(l)) ?? lines[0];
  return line && /QMNAME\(([^)]+)\)/u.exec(line)?.[1]?.trim();
}

/** Environment for an MQ worker so `ibmmq` loads the chosen library (ARC-025). Never contains secrets. */
export function workerEnvironment(
  location: ClientLocation,
  platform: NodeJS.Platform,
  base: Readonly<Record<string, string | undefined>>,
  dataFolder?: string,
): Record<string, string> {
  const env = new Map(Object.entries(base).flatMap(([k, v]) => (v === undefined ? [] : [[k, v] as const])));
  /** Windows does not look at capitals, and `Path` is the usual name there. Of two names, a program would get only one. */
  const set = (name: string, change: (current: string | undefined) => string): void => {
    const names = platform === 'win32' ? [...env.keys()].filter((k) => k.toUpperCase() === name) : [name];
    const current = names.map((k) => env.get(k)).find((v) => v);
    for (const k of names) env.delete(k);
    env.set(name, change(current));
  };

  // ibmmq first tries its own node_modules/ibmmq/redist folder; we never install one (MQIJS_NOREDIST),
  // and this makes it search the system library path, which we point at the chosen client.
  set('MQIJS_PREFER_INSTALLED_LIBRARY', () => '1');
  if (location.source === 'installed') set('MQ_INSTALLATION_PATH', () => location.root);
  // ibmmq reads and writes the texts of MQ structures as UTF-8. By default the client uses the character set
  // of the computer, and a value set for another program would damage them just the same.
  set('MQCCSID', () => '1208');
  // Elsewhere MQ_OVERRIDE_DATA_PATH is not enough: with a path of more than 16 characters the client also needs ~/.mqm.
  if (dataFolder !== undefined) set(platform === 'win32' ? 'MQ_OVERRIDE_DATA_PATH' : 'HOME', () => dataFolder);

  const prepend = (name: string, separator: string): void => set(name, (current) => (current ? `${location.libDir}${separator}${current}` : location.libDir));
  if (platform === 'win32') prepend('PATH', ';');
  else if (platform === 'darwin') prepend('DYLD_LIBRARY_PATH', ':');
  else prepend('LD_LIBRARY_PATH', ':');
  return Object.fromEntries(env);
}

/** Folder name of the bundled client for a platform, or undefined where none is shipped (ARC-041, ARC-044). */
export function bundledClientFolder(platform: NodeJS.Platform, arch: string): string | undefined {
  if (arch !== 'x64') return undefined;
  if (platform === 'win32') return 'win32-x64';
  if (platform === 'linux') return 'linux-x64';
  return undefined;
}
