/** Startup detection of the IBM MQ client and local installation (ARC-021 to ARC-024). */
import { app } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppStatus } from '../shared/types.ts';
import {
  bundledClientFolder,
  resolveLocalInstallation,
  resolveRemoteClient,
  type ClientChoice,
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

/** Settings arrive in M1 (SET-002); until then MQX_MQ_CLIENT=installed|<path> overrides the automatic choice. */
function clientChoice(): ClientChoice {
  const v = process.env['MQX_MQ_CLIENT'];
  if (!v || v === 'auto') return { mode: 'auto' };
  if (v === 'installed') return { mode: 'installed' };
  return { mode: 'custom', path: v };
}

export function detectClients(): ClientState {
  const probe: ClientProbe = {
    platform: process.platform,
    arch: process.arch,
    env: process.env,
    bundledRoot: bundledRoot(),
    exists: existsSync,
  };
  const remote = resolveRemoteClient(clientChoice(), probe);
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
