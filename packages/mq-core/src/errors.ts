/**
 * Serialisable MQ error that crosses process boundaries (ARC-032, MQO-070).
 * `details` carries context like v1 `Exception.Data`: Queue, Connection, Name, PCFError.
 */
export interface MqError {
  message: string;
  completionCode?: number;
  reasonCode?: number;
  /** MQRC_* or MQRCCF_* name; absent when unknown (MQO-071). */
  reasonName?: string;
  details: Record<string, string>;
}

export const MQRC = {
  CONNECTION_BROKEN: 2009,
  HCONN_ERROR: 2018,
  CONNECTION_QUIESCING: 2202,
  NO_MSG_AVAILABLE: 2033,
  NOT_AUTHORIZED: 2035,
  Q_MGR_NAME_ERROR: 2058,
  Q_MGR_NOT_AVAILABLE: 2059,
  UNKNOWN_OBJECT_NAME: 2085,
  RECONNECT_FAILED: 2548,
  CALL_INTERRUPTED: 2549,
} as const;

/** CON-060: these reasons trigger one reconnect-and-retry. */
export function isReconnectReason(reasonCode: number | undefined): boolean {
  return reasonCode === MQRC.HCONN_ERROR || reasonCode === MQRC.CONNECTION_BROKEN;
}

/** After these it is not known whether the queue manager did the last thing it was asked. The last two only come from a client that reconnects by itself, which ours is told not to do (CON-053): just in case. */
export function isUncertainReason(reasonCode: number | undefined): boolean {
  return isReconnectReason(reasonCode) || reasonCode === MQRC.RECONNECT_FAILED || reasonCode === MQRC.CALL_INTERRUPTED;
}

export function isMqError(value: unknown): value is MqError {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { message?: unknown }).message === 'string' &&
    typeof (value as { details?: unknown }).details === 'object'
  );
}

/** Everything known about an error, one thing per line, to copy into a report (UI-033). */
export function errorDetails(error: MqError): string {
  const code = error.completionCode === undefined ? [] : [`Completion code: ${error.completionCode}`];
  return [formatMqError(error), ...code, ...Object.entries(error.details).map(([name, value]) => `${name}: ${value}`)].join('\n');
}

/** One-line text for the UI: `MQRC_NOT_AUTHORIZED (2035)` style, as MQO-070 asks. */
export function formatMqError(error: MqError): string {
  if (error.reasonCode === undefined) return error.message;
  const reason = error.reasonName ? `${error.reasonName} (${error.reasonCode})` : `reason ${error.reasonCode}`;
  return `${error.message}: ${reason}`;
}
