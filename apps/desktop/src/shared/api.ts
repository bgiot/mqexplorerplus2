import type { AppStatus, ConnectRequest, ObjectKind, ObjectRows, QueueManagerDocument, Result, ThemeSetting } from './types.ts';

/** The only API the renderer sees: `window.mqx` (narrow, one function per use case). */
export interface MqxApi {
  getStatus(): Promise<AppStatus>;
  openQueueManager(request: ConnectRequest): Promise<Result<QueueManagerDocument>>;
  listObjects(connectionId: string, kind: ObjectKind): Promise<Result<string[]>>;
  /** Details of up to MAX_DESCRIBE_NAMES objects, one row per name in the same order (EXP-001). */
  describeObjects<K extends ObjectKind>(connectionId: string, kind: K, names: string[]): Promise<Result<ObjectRows[K][]>>;
  closeQueueManager(connectionId: string): Promise<Result<null>>;
  getTheme(): Promise<ThemeSetting>;
  setTheme(theme: ThemeSetting): Promise<Result<ThemeSetting>>;
  /** Called when a connection's MQ worker stops unexpectedly (ARC-012). Returns an unsubscribe function. */
  onConnectionLost(listener: (connectionId: string) => void): () => void;
}
