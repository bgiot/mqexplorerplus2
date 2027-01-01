// Plain data types shared by main, preload and renderer. Structured-clone safe only.
import type {
  ClientChoice,
  CcdtAddress,
  DirectAddress,
  TlsOptions,
  BrowseChunk,
  BrowseRequest,
  ConnectionParams,
  DumpProgress,
  LoadOptions,
  UnloadFilter,
  UnloadOptions,
  MessageBody,
  MessageKey,
  MessageProperties,
  MessageSummary,
  MqError,
  ObjectNameFilter,
  ObjectRows,
  PutOptions,
  PutRequest,
  QueueManagerInfo,
} from '@mqx/mq-core';

export type {
  ClientChoice,
  DumpProgress,
  LoadOptions,
  UnloadOptions,
  BrowseChunk,
  BrowseRequest,
  ConnectionParams,
  MessageBody,
  MessageKey,
  MessageProperties,
  MessageSummary,
  MqError,
  ObjectNameFilter,
  ObjectRows,
  PutOptions,
  PutRequest,
  QueueManagerInfo,
};

export type Result<T> = { ok: true; value: T } | { ok: false; error: MqError };

export type ObjectKind = keyof ObjectRows;

/** SET-002: 'system' follows the OS light/dark setting. */
export type ThemeSetting = 'system' | 'light' | 'dark';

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
  /** Seconds to wait for a connection (CON-053). */
  connectTimeout: number;
  /** Read and change queues without PCF commands where possible (MQO-021). */
  avoidPcf: boolean;
  mqClient: ClientChoice;
  theme: ThemeSetting;
  /** By itself, once a day (ARC-042). */
  checkForUpdates: boolean;
  /** Absent until the user changes it: see `wantsPrereleases`. */
  prereleases?: boolean | undefined;
  /** Keys of the columns shown in message lists, next to `#` (MSG-011). */
  messageColumns: string[];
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

type RemoteAddress = (DirectAddress | CcdtAddress) & {
  userId?: string | undefined;
  tls?: Omit<TlsOptions, 'keyRepositoryPassword'> | undefined;
};

/** Everything the page knows from settings.json. */
export interface SettingsState {
  settings: Settings;
  recentConnections: readonly RecentConnection[];
  /** Set when the settings file could not be read (SET-012). */
  notice?: string;
  /** Ids of the recent connections with a saved password (CON-034). */
  savedPasswords: readonly string[];
  /** Why passwords cannot be saved on this computer (CON-055). */
  cannotSavePasswords?: string;
  /** Settings of v1 were found and can be imported (SET-020). */
  v1Found: boolean;
  /** For the line about it (UI-080). */
  newVersion?: string;
}

/** Of a release: the page with its notes and files, or the installer for this system. */
export type ReleasePart = 'notes' | 'installer';

export type ConnectionFile = 'keyRepository' | 'ccdt' | 'securityExit';

export interface V1Import {
  recentConnections: number;
  /** What was not taken over. */
  skipped: string[];
  /** Connections that relied on the security exit of v1 (CON-079). */
  withUserId: number;
}

/** What the application menu asks the page to do. */
/** Refresh reads the details of the objects shown, or the queue from the top; Reload reads the list of objects. */
export type ReadAgain = 'refresh' | 'reload';

/** For the icon of the app: from 0 to 1, or null when nothing takes long. */
export type AppProgress = number | 'unknown' | null;

export type MenuCommand = { type: 'open'; target: OpenTarget; mode: 'local' | 'remote' } | { type: 'openRecent'; id: string } | { type: 'settings' } | { type: 'parserEditor' } | { type: 'importV1' } | { type: 'checkForUpdates' } | { type: 'readAgain'; what: ReadAgain };

export type ClientSource = 'bundled' | 'installed' | 'custom';

/** What the app found at startup (ARC-021 to ARC-024). Paths only, no secrets. */
export interface AppStatus {
  version: string;
  platform: string;
  remoteClient: { source: ClientSource; root: string; version?: string } | null;
  /** `queueManager`: the one to propose, when there is any (CON-003). */
  localInstallation: { root: string; queueManager?: string } | null;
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
  /** Fill empty passwords in with those saved for this connection. The page never sees them. */
  useSaved?: boolean | undefined;
  /** Save the passwords once connected; otherwise forget saved ones (CON-034). */
  remember?: boolean | undefined;
}

/** The passwords a connection can have. */
export interface PasswordKinds {
  password: boolean;
  keyRepositoryPassword: boolean;
}

/** CON-063. Only the passwords that main asked for; it knows the rest. */
export interface ReconnectRequest {
  connectionId: string;
  password?: string | undefined;
  keyRepositoryPassword?: string | undefined;
}

/** First these passwords must be typed: they are not saved, or were refused with `error`. */
export interface PasswordQuestion {
  ask: PasswordKinds;
  error?: MqError;
  /** The user chose to remember the passwords of this connection: what is typed now is saved too, once it works. */
  remember: boolean;
}
export type ReconnectReply = { doc: QueueManagerDocument } | PasswordQuestion;

/** A message parser definition (spec 07). The page sees only the name of the file, not its folder. */
export interface ParserFile {
  name: string;
  text: string;
}

/** The definition last used for a queue (PRS-022). Kept in settings.json, never sent to the page. */
export interface QueueParser {
  queueManagerId: string;
  queue: string;
  path: string;
}

/** A file chosen to put as one message (MSG-067). The path stays in main. */
export interface PutFile {
  fileId: string;
  name: string;
  size: number;
  /** It is text without doubt; otherwise only the user knows. */
  isText: boolean;
}
export type PutFileRequest = PutOptions & { queue: string; asText: boolean };

export interface TextFile {
  name: string;
  lines: string[];
}

export interface ExportProgress {
  written: number;
  /** Messages that were no longer on the queue. */
  gone: number;
}

/** A file the user chose in a native dialog. The path stays in main. */
export interface ChosenFile {
  fileId: string;
  name: string;
}
export type DumpFile = ChosenFile;

export type DumpRequest =
  | { type: 'unload'; queue: string; fileId: string; keys?: MessageKey[] | undefined; filter?: UnloadFilter | undefined; options: UnloadOptions }
  | { type: 'load'; queue: string; fileId: string; options: LoadOptions }
  | { type: 'check'; fileId: string };

