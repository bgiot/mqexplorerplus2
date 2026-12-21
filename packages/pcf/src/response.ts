import { MQ } from './constants.ts';
import type { PcfMessage, PcfParameter, PcfPlatform } from './types.ts';

/** A PCF reply with `CompCode != MQCC_OK` (MQO-053). `reason` is an MQRC_* or MQRCCF_* code. */
export class PcfError extends Error {
  constructor(
    readonly compCode: number,
    readonly reason: number,
    readonly command: number,
  ) {
    super(`PCF command ${command} failed: completion code ${compCode}, reason ${reason}`);
    this.name = 'PcfError';
  }
}

/** Raised when a required parameter is missing or has another type (v1 `MQRCCF_CFIL_PARM_ID_ERROR` case). */
export class PcfParameterError extends Error {
  constructor(
    readonly parameter: number,
    readonly problem: 'not-found' | 'wrong-type',
  ) {
    super(`PCF parameter ${parameter}: ${problem}`);
    this.name = 'PcfParameterError';
  }
}

/**
 * Decides when all replies to one command have arrived (MQO-052).
 * - distributed: the reply whose MQCFH.Control is MQCFC_LAST;
 * - z/OS: every response set named in MQBACF_RESPONSE_SET / MQBACF_RESPONSE_ID has sent its last message
 *   (port of v1 `PCFAgentResponseTracker390`).
 */
export interface ResponseTracker {
  /** Records a reply; returns true when it completes the response. */
  add(reply: PcfMessage): boolean;
}

export function createResponseTracker(platform: PcfPlatform): ResponseTracker {
  if (platform === 'distributed') {
    return { add: (reply) => reply.header.control === MQ.MQCFC_LAST };
  }

  const pending = new Set<string>();
  return {
    add(reply) {
      let current: string | undefined;
      for (const p of reply.parameters) {
        if (p.kind !== 'bytes') continue;
        if (p.id === MQ.MQBACF_RESPONSE_SET) {
          pending.add(toHex(p.value));
        } else if (p.id === MQ.MQBACF_RESPONSE_ID) {
          current = toHex(p.value);
          pending.add(current);
        }
      }
      if (reply.header.control === MQ.MQCFC_LAST && current !== undefined) {
        pending.delete(current);
      }
      return pending.size === 0;
    },
  };
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Throws the first failed reply as a PcfError (MQO-053). Call after all replies have been read. */
export function throwIfFailed(replies: readonly PcfMessage[]): void {
  const failed = replies.find((r) => r.header.compCode !== MQ.MQCC_OK);
  if (failed) throw new PcfError(failed.header.compCode, failed.header.reason, failed.header.command);
}

// ---------------------------------------------------------------------------
// Parameter accessors. Strings are returned without MQ's trailing blank and NUL padding.

/** Removes trailing blanks and NULs, as MQ pads fixed-length fields with them. */
export function trimMq(value: string): string {
  return value.replace(/[ \0]+$/u, '');
}

export function findParameter(message: PcfMessage | PcfParameter[], id: number): PcfParameter | undefined {
  const list = Array.isArray(message) ? message : message.parameters;
  return list.find((p) => p.id === id);
}

function expectParameter<K extends PcfParameter['kind']>(
  message: PcfMessage | PcfParameter[],
  id: number,
  kind: K,
): Extract<PcfParameter, { kind: K }> {
  const p = findParameter(message, id);
  if (!p) throw new PcfParameterError(id, 'not-found');
  if (p.kind !== kind) throw new PcfParameterError(id, 'wrong-type');
  return p as Extract<PcfParameter, { kind: K }>;
}

export function getInt(message: PcfMessage | PcfParameter[], id: number): number {
  return expectParameter(message, id, 'int').value;
}

export function getIntList(message: PcfMessage | PcfParameter[], id: number): number[] {
  return expectParameter(message, id, 'int-list').values;
}

export function getString(message: PcfMessage | PcfParameter[], id: number): string {
  return trimMq(expectParameter(message, id, 'string').value);
}

export function getStringList(message: PcfMessage | PcfParameter[], id: number): string[] {
  return expectParameter(message, id, 'string-list').values.map(trimMq);
}

/** Like getStringList, but an absent parameter is an empty list (generic inquiries that match nothing omit it). */
export function getStringListOrEmpty(message: PcfMessage | PcfParameter[], id: number): string[] {
  return findParameter(message, id) === undefined ? [] : getStringList(message, id);
}

export function getBytes(message: PcfMessage | PcfParameter[], id: number): Uint8Array {
  return expectParameter(message, id, 'bytes').value;
}
