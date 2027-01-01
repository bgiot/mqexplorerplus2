/** User settings (spec 09 §1): defaults, limits and validation shared by the store and the settings form. */
import { EBCDIC_CCSIDS } from '@mqx/codepages';
import { DEFAULT_DEPTH_THRESHOLD, parseDepthThreshold } from '@mqx/mq-core';
import type { Settings } from './types.ts';

export const DEFAULT_SETTINGS: Settings = {
  autoRefreshInterval: 15,
  defaultPort: 1414,
  defaultChannel: 'SYSTEM.ADMIN.SVRCONN',
  depthWarningThreshold: DEFAULT_DEPTH_THRESHOLD,
  maxRecentConnections: 10,
  browseLimit: 500,
  ebcdicCodePage: 'CP500',
  putPriority: 5,
  connectTimeout: 60,
  avoidPcf: false,
  mqClient: { mode: 'auto' },
  theme: 'system',
  checkForUpdates: true,
  messageColumns: ['putTime', 'length', 'format', 'priority', 'preview', 'ccsid', 'encoding', 'msgId', 'msgIdBytes', 'correlId', 'correlIdBytes', 'groupId', 'groupIdBytes', 'sequence'],
};

const wholeNumber = (min: number, max: number) => (v: number) =>
  Number.isInteger(v) && v >= min && v <= max ? undefined : `Enter a whole number from ${min} to ${max}`;

export const MAX_BROWSE_LIMIT = 100_000;

export const EBCDIC_CODE_PAGES: readonly string[] = EBCDIC_CCSIDS.map((ccsid) => `CP${String(ccsid).padStart(3, '0')}`);

/** CCSID of an `ebcdicCodePage` setting. */
export const ebcdicCcsid = (codePage: string): number => Number(codePage.slice(2));

/** One message per invalid field; an empty object means valid (UI-040). */
export function validateSettings(s: Settings): Partial<Record<keyof Settings, string>> {
  const errors = {
    autoRefreshInterval: wholeNumber(1, 86_400)(s.autoRefreshInterval),
    defaultPort: wholeNumber(1, 65_535)(s.defaultPort),
    defaultChannel: s.defaultChannel.trim() === '' || s.defaultChannel.length > 20 ? 'Enter a channel name of at most 20 characters' : undefined,
    depthWarningThreshold: parseDepthThreshold(s.depthWarningThreshold)
      ? undefined
      : 'Enter a number of messages, or a percentage from 0% to 100%',
    maxRecentConnections: wholeNumber(1, 20)(s.maxRecentConnections),
    browseLimit: wholeNumber(1, MAX_BROWSE_LIMIT)(s.browseLimit),
    ebcdicCodePage: EBCDIC_CODE_PAGES.includes(s.ebcdicCodePage) ? undefined : 'Choose an EBCDIC code page',
    putPriority: wholeNumber(0, 9)(s.putPriority),
    connectTimeout: wholeNumber(5, 600)(s.connectTimeout),
    mqClient: s.mqClient.mode === 'custom' && s.mqClient.path === '' ? 'Choose the folder of the MQ client' : undefined,
  };
  return Object.fromEntries(Object.entries(errors).filter(([, message]) => message !== undefined));
}
