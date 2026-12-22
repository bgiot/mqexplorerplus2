/** Startup detection of the IBM MQ client and local installation (ARC-021 to ARC-024). */
import { app } from 'electron';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppStatus, ClientChoice } from '../shared/types.ts';
import {
  bundledClientFolder,
  resolveLocalInstallation,
  listCommand,
  preferredQueueManager,
  readVersion,
  resolveRemoteClient,
  versionCommand,
  type ClientLocation,
  type ClientProbe,
} from './mq-client.ts';

export interface ClientState {
  remote: ClientLocation | undefined;
  local: ClientLocation | undefined;
  status: AppStatus;
}

/** Bundled client: `resources/mq-client/<platform>-<arch>` (app resources when packaged, the app folder in development). */
function bundledRoot(): string | undefined {
  const folder = bundledClientFolder(process.platform, process.arch);
  if (!folder) return undefined;
  const base = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources');
  return join(base, 'mq-client', folder);
}

function bundledVersion(root: string): string | undefined {
  try {
    const v = JSON.parse(readFileSync(join(root, 'mqx-client-version.json'), 'utf8')) as { vrmf?: unknown };
    return typeof v.vrmf === 'string' ? v.vrmf : undefined;
  } catch {
    return undefined;
  }
}

/** Asks an installed client for its version. Undefined when it cannot tell. */
export function installedVersion(location: ClientLocation): Promise<string | undefined> {
  const { file, args } = versionCommand(location, process.platform);
  return new Promise((resolve) => {
    execFile(file, args, { timeout: 10_000, windowsHide: true }, (error, stdout) => resolve(error ? undefined : readVersion(stdout)));
  });
}

/** The queue manager of this computer to propose (CON-003). Undefined when there is none, or when MQ cannot tell in time. */
export function localQueueManager(location: ClientLocation): Promise<string | undefined> {
  const { file, args } = listCommand(location, process.platform);
  return new Promise((resolve) => {
    // The page waits for this, so not for long.
    execFile(file, args, { timeout: 3_000, windowsHide: true }, (error, stdout) => resolve(error ? undefined : preferredQueueManager(stdout)));
  });
}

/** MQX_MQ_CLIENT=auto|installed|<path> overrides the setting, for tests and support. */
function clientChoice(setting: ClientChoice): ClientChoice {
  const v = process.env['MQX_MQ_CLIENT'];
  if (!v) return setting;
  if (v === 'auto') return { mode: 'auto' };
  if (v === 'installed') return { mode: 'installed' };
  return { mode: 'custom', path: v };
}

export function detectClients(setting: ClientChoice): ClientState {
  const probe: ClientProbe = {
    platform: process.platform,
    arch: process.arch,
    env: process.env,
    bundledRoot: bundledRoot(),
    exists: existsSync,
  };
  const remote = resolveRemoteClient(clientChoice(setting), probe);
  const local = resolveLocalInstallation(probe);
  const version = remote?.source === 'bundled' ? bundledVersion(remote.root) : undefined;
  return {
    remote,
    local,
    status: {
      version: app.getVersion(),
      platform: `${process.platform}-${process.arch}`,
      remoteClient: remote ? { source: remote.source, root: remote.root, ...(version ? { version } : {}) } : null,
      localInstallation: local ? { root: local.root } : null,
    },
  };
}
