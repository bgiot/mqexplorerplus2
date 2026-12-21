import type { MqError } from '@mqx/mq-core';
import { PcfError } from '@mqx/pcf';
import { isIbmMqError, reasonName } from './mqi.ts';
import { PcfTimeoutError } from './pcf-agent.ts';

/** Converts anything thrown by MQ code into the serialisable MqError (ARC-032, MQO-070). */
export function toMqError(e: unknown, message: string, details: Record<string, string> = {}): MqError {
  if (isIbmMqError(e)) {
    const name = reasonName(e.mqrc);
    return { message, completionCode: e.mqcc, reasonCode: e.mqrc, ...(name ? { reasonName: name } : {}), details };
  }
  if (e instanceof PcfError) {
    const name = reasonName(e.reason);
    return { message, completionCode: e.compCode, reasonCode: e.reason, ...(name ? { reasonName: name } : {}), details };
  }
  if (e instanceof PcfTimeoutError) {
    return { message: `${message}: ${e.message}`, reasonCode: 2033, reasonName: 'MQRC_NO_MSG_AVAILABLE', details };
  }
  const text = e instanceof Error ? e.message : String(e);
  return { message: `${message}: ${text}`, details };
}
