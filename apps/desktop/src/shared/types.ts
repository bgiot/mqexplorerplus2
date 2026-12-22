// Plain data types shared by main, preload and renderer. Structured-clone safe only.
import type { MqError, ObjectNameFilter, ObjectRows, QueueManagerInfo, ConnectionParams } from '@mqx/mq-core';

export type { ConnectionParams, MqError, ObjectNameFilter, ObjectRows, QueueManagerInfo };

export type Result<T> = { ok: true; value: T } | { ok: false; error: MqError };

export type ObjectKind = keyof ObjectRows;

/** SET-002: 'system' follows the OS light/dark setting. */
export type ThemeSetting = 'system' | 'light' | 'dark';

/** Which IBM MQ client remote connections use (ARC-021). */
export type ClientChoice = { mode: 'auto' } | { mode: 'installed' } | { mode: 'custom'; path: string };

/** User settings (spec 09 §1). */
export interface Settings {
  /** Seconds between automatic refreshes (EXP-010). */
  autoRefreshInterval: number;
  defaultPort: number;
  defaultChannel: string;
  /** Number of messages or percentage of the maximum depth (EXP-030). */
  depthWarningThreshold: string;
  maxRecentConnections: number;
  mqClient: ClientChoice;
  theme: ThemeSetting;
}

interface RecentBase {
  id: string;
  queueManager: string;
  filter: { prefix: string } | { queues: string[] };
  /** ISO date */
  lastUsed: string;
}

/** Spec 09 §4. Never holds a password (CON-034). */
export type RecentConnection =
  | (RecentBase & { kind: 'localManager' })
  | (RecentBase & { kind: 'remoteManager'; host: string; port: number; channel: string; userId?: string | undefined });

/** Everything the page knows from settings.json. */
export interface SettingsState {
  settings: Settings;
  recentConnections: readonly RecentConnection[];
  /** Set when the settings file could not be read (SET-012). */
  notice?: string;
}

/** What the application menu asks the page to do. */
export type MenuCommand = { type: 'open'; mode: 'local' | 'remote' } | { type: 'openRecent'; id: string } | { type: 'settings' };

export type ClientSource = 'bundled' | 'installed' | 'custom';

/** What the app found at startup (ARC-021 to ARC-024). Paths only, no secrets. */
export interface AppStatus {
  version: string;
  platform: string;
  remoteClient: { source: ClientSource; root: string; version?: string } | null;
  localInstallation: { root: string } | null;
}

/** An open queue manager document (spec 04). */
export interface QueueManagerDocument {
  connectionId: string;
  title: string;
  info: QueueManagerInfo;
  filter: ObjectNameFilter;
}

export interface ConnectRequest {
  params: ConnectionParams;
  filter: ObjectNameFilter;
}
