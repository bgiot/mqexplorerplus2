import type {
  AppStatus,
  ConnectRequest,
  MenuCommand,
  ObjectKind,
  ObjectRows,
  QueueManagerDocument,
  Result,
  Settings,
  SettingsState,
} from './types.ts';

/** The only API the renderer sees: `window.mqx` (narrow, one function per use case). */
export interface MqxApi {
  getStatus(): Promise<AppStatus>;
  openQueueManager(request: ConnectRequest): Promise<Result<QueueManagerDocument>>;
  listObjects(connectionId: string, kind: ObjectKind): Promise<Result<string[]>>;
  /** Details of up to MAX_DESCRIBE_NAMES objects, one row per name in the same order (EXP-001). */
  describeObjects<K extends ObjectKind>(connectionId: string, kind: K, names: string[]): Promise<Result<ObjectRows[K][]>>;
  closeQueueManager(connectionId: string): Promise<Result<null>>;
  getSettings(): Promise<SettingsState>;
  /** Saves and applies at once (SET-001); the new state also arrives through onSettingsChanged. */
  saveSettings(settings: Settings): Promise<Result<null>>;
  clearRecentConnections(): Promise<Result<null>>;
  /** Native folder dialog for a custom MQ client; null when cancelled. */
  chooseMqClientFolder(): Promise<Result<string | null>>;
  onSettingsChanged(listener: (state: SettingsState) => void): () => void;
  onMenuCommand(listener: (command: MenuCommand) => void): () => void;
  /** Called when a connection's MQ worker stops unexpectedly (ARC-012). Returns an unsubscribe function. */
  onConnectionLost(listener: (connectionId: string) => void): () => void;
}
