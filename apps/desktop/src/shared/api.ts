import type { AppStatus, ConnectRequest, ObjectKind, QueueManagerDocument, Result, ThemeSetting } from './types.ts';

/** The only API the renderer sees: `window.mqx` (narrow, one function per use case). */
export interface MqxApi {
  getStatus(): Promise<AppStatus>;
  openQueueManager(request: ConnectRequest): Promise<Result<QueueManagerDocument>>;
  listObjects(connectionId: string, kind: ObjectKind): Promise<Result<string[]>>;
  closeQueueManager(connectionId: string): Promise<Result<null>>;
  getTheme(): Promise<ThemeSetting>;
  setTheme(theme: ThemeSetting): Promise<Result<ThemeSetting>>;
  /** Called when a connection's MQ worker stops unexpectedly (ARC-012). Returns an unsubscribe function. */
  onConnectionLost(listener: (connectionId: string) => void): () => void;
}
