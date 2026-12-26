import { existsSync, mkdirSync, mkdtempSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import type { ClientLocation } from './mq-client.ts';

type Environment = Readonly<Record<string, string | undefined>>;

/** Such a client keeps its data in the home folder, and cannot connect when that fails (2009). */
function canUseHome(platform: NodeJS.Platform, env: Environment): boolean {
  const home = platform === 'win32' ? `${env['HOMEDRIVE'] ?? ''}${env['HOMEPATH'] ?? ''}` : env['HOME'];
  if (!home || !existsSync(home)) return false;
  try {
    // The folders the client makes itself. Permissions on Windows only show by trying.
    const errors = path.join(home, 'IBM', 'MQ', 'data', 'errors');
    mkdirSync(errors, { recursive: true });
    if (platform !== 'win32') mkdirSync(path.join(home, '.mqm'), { recursive: true });
    for (const folder of [path.dirname(errors), errors]) rmdirSync(mkdtempSync(path.join(folder, 'mqx-')));
    return true;
  } catch {
    return false;
  }
}

/**
 * Folder for the data of the MQ client when it cannot use its own in the home folder, for example under `runas`, in a
 * service or in a container (ARC-025). `create` makes it: MQ does not. Only the user may write there, because a
 * configuration file in it could name programs to load.
 */
export function mqDataFolder(location: ClientLocation, platform: NodeJS.Platform, env: Environment, create: () => string): string | undefined {
  // On macOS the installed client is of the same kind.
  const portable = platform === 'darwin' || location.source === 'bundled' || (location.source === 'custom' && existsSync(path.join(location.root, 'README.Redist')));
  if (!portable || env['MQ_OVERRIDE_DATA_PATH'] || canUseHome(platform, env)) return undefined;
  try {
    return create();
  } catch {
    return undefined; // MQ then says which folder it needs
  }
}
