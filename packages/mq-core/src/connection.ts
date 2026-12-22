/** Server bindings to a queue manager on this machine (CON-001). An empty name means the default queue manager. */
export interface LocalConnectionParams {
  kind: 'local';
  queueManager: string;
}

/** MQ client connection over TCP (CON-002). */
export interface RemoteConnectionParams {
  kind: 'remote';
  queueManager: string;
  host: string;
  port: number;
  channel: string;
  /** When set, sent with the password in MQCSP (CON-041). Empty or absent: the OS user flows (CON-040). */
  userId?: string;
  password?: string;
}

export type ConnectionParams = LocalConnectionParams | RemoteConnectionParams;

/** Queue manager family, decides the PCF dialect (MQO-051). */
export type PlatformFamily = 'zos' | 'distributed';

/** MQPL_ZOS. Kept here so mq-core stays free of MQ libraries. */
export const MQPL_ZOS = 1;

export function platformFamily(mqPlatform: number): PlatformFamily {
  return mqPlatform === MQPL_ZOS ? 'zos' : 'distributed';
}

/** What the app knows about a connected queue manager (MQO-001). */
export interface QueueManagerInfo {
  name: string;
  /** MQIA_CODED_CHAR_SET_ID */
  ccsid: number;
  /** MQIA_PLATFORM (MQPL_*) */
  platform: number;
  commandInputQueue: string;
  /** CON-014 */
  uniqueId: string;
  /** CON-016 */
  connectionInfo: string;
  /** Channel the app itself is connected through; absent for a local connection. */
  channel?: string;
}

/** CON-014: `NAME/localhost` or `NAME/host/port/channel/userId`. */
export function queueManagerUniqueId(params: ConnectionParams, actualName: string): string {
  if (params.kind === 'local') return `${actualName}/localhost`;
  return [actualName, params.host, params.port, params.channel, params.userId ?? ''].join('/');
}

/** CON-016: `QMNAME (local)` or `QMNAME (userId@host:port/channel)`, `<nobody>` without a user ID. */
export function connectionInfo(params: ConnectionParams, actualName: string): string {
  if (params.kind === 'local') return `${actualName} (local)`;
  const user = params.userId ? params.userId : '<nobody>';
  return `${actualName} (${user}@${params.host}:${params.port}/${params.channel})`;
}

/** Text without secrets, for logs (NFR-021). */
export function describeConnection(params: ConnectionParams): string {
  return connectionInfo(params, params.queueManager || '<default>');
}
