// Plain data types shared by main, preload and renderer. Structured-clone safe only.
import type {
  BrowseChunk,
  BrowseRequest,
  ConnectionParams,
  MessageBody,
  MessageKey,
  MessageSummary,
  MqError,
  ObjectNameFilter,
  ObjectRows,
  PutRequest,
  QueueManagerInfo,
} from '@mqx/mq-core';

export type {
  BrowseChunk,
  BrowseRequest,
  ConnectionParams,
  MessageBody,
  MessageKey,
  MessageSummary,
  MqError,
  ObjectNameFilter,
  ObjectRows,
  PutRequest,
  QueueManagerInfo,
};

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
  /** Messages read by one browse (MSG-020). */
  browseLimit: number;
  /** `CP` and a CCSID, for example CP500 (MSG-051). */
  ebcdicCodePage: string;
  /** Filled in for new messages (MSG-063). */
  putPriority: number;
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
export type RecentConnection = RecentBase &
  (({ kind: 'localManager' } | { kind: 'localQueue'; queue: string }) | (({ kind: 'remoteManager' } | { kind: 'remoteQueue'; queue: string }) & RemoteAddress));

interface RemoteAddress {
  host: string;
  port: number;
  channel: string;
  userId?: string | undefined;
}

/** Everything the page knows from settings.json. */
export interface SettingsState {
  settings: Settings;
  recentConnections: readonly RecentConnection[];
  /** Set when the settings file could not be read (SET-012). */
  notice?: string;
}

/** What the application menu asks the page to do. */
export type MenuCommand = { type: 'open'; target: OpenTarget; mode: 'local' | 'remote' } | { type: 'openRecent'; id: string } | { type: 'settings' };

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

export type OpenTarget = 'queueManager' | 'queue';

export interface ConnectRequest {
  params: ConnectionParams;
  filter: ObjectNameFilter;
  /** For a queue, the page adds it to the recent connections itself once the queue is known (CON-030). */
  target: OpenTarget;
}

export interface TextFile {
  name: string;
  lines: string[];
}

export interface ExportProgress {
  written: number;
  /** Messages that were no longer on the queue. */
  gone: number;
}
