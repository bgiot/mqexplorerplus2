/** Server bindings to a queue manager on this machine (CON-001). An empty name means the default queue manager. */
export interface LocalConnectionParams {
  kind: 'local';
  queueManager: string;
}

/** CON-050 */
export interface TlsOptions {
  /** SSLCIPH. Empty only with a CCDT, which has its own. */
  cipherSpec: string;
  /** Path of a key repository: .kdb with stash file, or .p12. */
  keyRepository: string;
  keyRepositoryPassword?: string | undefined;
  certificateLabel?: string | undefined;
  /** SSLPEER: what the certificate of the queue manager must say. */
  peerName?: string | undefined;
  fips?: boolean | undefined;
}

/** CON-052 */
export interface SecurityExitOptions {
  /** Library and entry point, for example `amqrspin(SCY_NTLM)`. */
  name: string;
  data?: string | undefined;
}

export interface DirectAddress {
  host: string;
  port: number;
  channel: string;
  securityExit?: SecurityExitOptions | undefined;
  ccdtUrl?: undefined;
}

/** CON-051: the client channel definition table says where to connect. */
export interface CcdtAddress {
  /** URL (file, http, https, ftp) or path. */
  ccdtUrl: string;
}

/** MQ client connection over TCP (CON-002). */
export type RemoteConnectionParams = {
  kind: 'remote';
  queueManager: string;
  /** When set, sent with the password in MQCSP (CON-041). Empty or absent: the OS user flows (CON-040). */
  userId?: string | undefined;
  password?: string | undefined;
  tls?: TlsOptions | undefined;
  /** CON-053: the MQ client reconnects by itself, to the same queue manager. */
  reconnect?: boolean | undefined;
} & (DirectAddress | CcdtAddress);

/** Which IBM MQ client remote connections use (ARC-021). */
export type ClientChoice = { mode: 'auto' } | { mode: 'installed' } | { mode: 'custom'; path: string };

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
  /** MQO-001: absent for a client connection until `readCcsid` was asked, and when the queue manager does not tell. */
  ccsid?: number;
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

/** CON-014: `NAME/localhost`, `NAME/host/port/channel/userId` or `NAME/ccdt/url/userId`. */
export function queueManagerUniqueId(params: ConnectionParams, actualName: string): string {
  if (params.kind === 'local') return `${actualName}/localhost`;
  const address = params.ccdtUrl === undefined ? [params.host, params.port, params.channel] : ['ccdt', params.ccdtUrl];
  return [actualName, ...address, params.userId ?? ''].join('/');
}

/** CON-016: `QMNAME (local)` or `QMNAME (userId@host:port/channel)`, `<nobody>` without a user ID. */
export function connectionInfo(params: ConnectionParams, actualName: string): string {
  if (params.kind === 'local') return `${actualName} (local)`;
  const user = params.userId ? params.userId : '<nobody>';
  return `${actualName} (${user}@${addressText(params)})`;
}

export const addressText = (address: DirectAddress | CcdtAddress): string =>
  address.ccdtUrl === undefined
    ? `${address.host}:${address.port}/${address.channel}`
    : `CCDT ${address.ccdtUrl.split(/[\\/]/u).findLast((part) => part !== '') ?? ''}`;

/** Text without secrets, for logs (NFR-021). */
export function describeConnection(params: ConnectionParams): string {
  return connectionInfo(params, params.queueManager || '<default>');
}
