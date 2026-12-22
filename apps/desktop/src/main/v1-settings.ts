/** Reads the settings file of MQ Explorer Plus v1 (SET-020, SET-021). Pure, so it is unit-tested on any OS. */
import { randomUUID } from 'node:crypto';
import { readXml, type XmlElement } from '@mqx/parser';
import { RecentConnectionSchema } from '../shared/schemas.ts';
import { isRemote } from '../shared/recent.ts';
import { validateSettings } from '../shared/settings.ts';
import type { RecentConnection, Settings } from '../shared/types.ts';

export interface V1Settings {
  settings: Partial<Settings>;
  /** Most recent first, as in the file. */
  recentConnections: RecentConnection[];
  skipped: string[];
  withUserId: number;
}

/** Where each setting is, and its name for the user. v1 does not write settings that have their default value. */
const SETTINGS = [
  ['general', 'autoRefreshInterval', 'autoRefreshInterval', 'Auto refresh interval'],
  ['general', 'ebcdicCodePage', 'ebcdicCodePage', 'EBCDIC code page'],
  ['messages', 'browseLimit', 'browseLimit', 'Browse limit'],
  ['messages', 'putPriority', 'putPriority', 'Put priority'],
  ['queues', 'depthWarningThreshold', 'depthWarningThreshold', 'Queue depth warning'],
  ['connection', 'port', 'defaultPort', 'Default port'],
  ['connection', 'channel', 'defaultChannel', 'Default channel'],
  ['connection', 'maxRecentList', 'maxRecentConnections', 'Recent connections'],
] as const;

const elements = (parent: XmlElement | undefined): XmlElement[] => (parent?.children ?? []).filter((c) => c.type === 'element');
const child = (parent: XmlElement | undefined, name: string) => elements(parent).find((e) => e.name === name);
const attribute = (e: XmlElement | undefined, name: string) => e?.attributes.find((a) => a.name === name)?.value;

/** Throws when this is not a settings file of v1. `defaults` are only for checking values. */
export function readV1Settings(text: string, defaults: Settings, now: Date): V1Settings {
  const { root } = readXml(text);
  if (root.name !== 'mqexplorerplus') throw new Error('This is not a settings file of MQ Explorer Plus');
  const skipped: string[] = [];
  let settings: Partial<Settings> = {};
  for (const [section, name, key, label] of SETTINGS) {
    const raw = attribute(child(root, section), name);
    if (raw === undefined) continue;
    const value = typeof defaults[key] === 'number' ? Number(raw) : raw;
    if (validateSettings({ ...defaults, [key]: value })[key] === undefined) settings = { ...settings, [key]: value };
    else skipped.push(`${label}: ${raw}`);
  }

  const recentConnections: RecentConnection[] = [];
  for (const e of elements(child(child(root, 'connection'), 'recentList'))) {
    if (e.name === 'clear') continue; // .NET collections may start with it
    const get = (name: string) => attribute(e, name);
    const queues = (get('queues') ?? '').split(',').map((q) => q.trim()).filter((q) => q !== '');
    const entry = {
      id: randomUUID(),
      kind: e.name,
      queueManager: get('manager') ?? '',
      filter: queues.length > 0 ? { queues } : { prefix: get('filter') ?? '' },
      lastUsed: now.toISOString(),
      ...(e.name.endsWith('Queue') ? { queue: get('queue') ?? '' } : {}),
      ...(e.name.startsWith('remote')
        ? { host: get('host') ?? '', port: Number(get('port') ?? defaults.defaultPort), channel: get('channel') ?? '', ...(get('userid') ? { userId: get('userid') } : {}) }
        : {}),
    };
    const parsed = RecentConnectionSchema.safeParse(entry);
    if (parsed.success) recentConnections.push(parsed.data);
    else skipped.push(`Recent connection: ${entry.queueManager || e.name}`);
  }
  return { settings, recentConnections, skipped, withUserId: recentConnections.filter((r) => isRemote(r) && r.userId).length };
}
