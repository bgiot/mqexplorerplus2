/** zod schemas for everything that crosses a process boundary (ARC-030, ARC-014: validate on receipt). */
import { z } from 'zod';
import { DEFAULT_SETTINGS, validateSettings } from './settings.ts';
import type { RecentConnection, Settings } from './types.ts';

const mqName = z.string().max(48);

export const ConnectionParamsSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('local'), queueManager: mqName }),
  z.object({
    kind: z.literal('remote'),
    queueManager: mqName,
    host: z.string().min(1).max(255),
    port: z.number().int().min(1).max(65535),
    channel: z.string().min(1).max(20),
    userId: z.string().max(1024).optional(),
    password: z.string().max(1024).optional(),
  }),
]);

export const ObjectNameFilterSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('prefix'), prefix: mqName }),
  z.object({ kind: z.literal('static'), names: z.array(mqName.min(1)).min(1).max(10_000).readonly() }),
]);

export const ConnectRequestSchema = z.object({ params: ConnectionParamsSchema, filter: ObjectNameFilterSchema });
export const ConnectionIdSchema = z.string().uuid();
export const ObjectKindSchema = z.enum(['queues', 'channels', 'listeners']);
export const ThemeSchema = z.enum(['system', 'light', 'dark']);
export const ListObjectsRequestSchema = z.object({ connectionId: ConnectionIdSchema, kind: ObjectKindSchema });

/** One describe request holds the MQ worker for its whole duration, so the renderer asks in small batches. */
export const MAX_DESCRIBE_NAMES = 200;
const ObjectNamesSchema = z.array(mqName.min(1)).min(1).max(MAX_DESCRIBE_NAMES);
export const DescribeObjectsRequestSchema = z.object({
  connectionId: ConnectionIdSchema,
  kind: ObjectKindSchema,
  names: ObjectNamesSchema,
});

const ClientChoiceSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('auto') }),
  z.object({ mode: z.literal('installed') }),
  z.object({ mode: z.literal('custom'), path: z.string().max(4096) }),
]);

/** Types here, limits in validateSettings, so the form and the store apply the same rules. */
export const SettingsSchema: z.ZodType<Settings> = z
  .object({
    autoRefreshInterval: z.number().default(DEFAULT_SETTINGS.autoRefreshInterval),
    defaultPort: z.number().default(DEFAULT_SETTINGS.defaultPort),
    defaultChannel: z.string().default(DEFAULT_SETTINGS.defaultChannel),
    depthWarningThreshold: z.string().default(DEFAULT_SETTINGS.depthWarningThreshold),
    maxRecentConnections: z.number().default(DEFAULT_SETTINGS.maxRecentConnections),
    mqClient: ClientChoiceSchema.default(DEFAULT_SETTINGS.mqClient),
    theme: ThemeSchema.default(DEFAULT_SETTINGS.theme),
  })
  .refine((s) => Object.keys(validateSettings(s)).length === 0, 'Invalid settings');

const recentBase = {
  id: z.string().min(1),
  queueManager: mqName,
  filter: z.union([z.strictObject({ prefix: mqName }), z.strictObject({ queues: z.array(mqName.min(1)).min(1) })]),
  lastUsed: z.string(),
};
const RecentConnectionSchema: z.ZodType<RecentConnection> = z.discriminatedUnion('kind', [
  z.object({ ...recentBase, kind: z.literal('localManager') }),
  z.object({
    ...recentBase,
    kind: z.literal('remoteManager'),
    host: z.string().min(1),
    port: z.number().int(),
    channel: z.string().min(1),
    userId: z.string().optional(),
  }),
]);

/** settings.json (SET-010). */
export const SettingsFileSchema = z.object({
  schemaVersion: z.literal(1),
  settings: SettingsSchema,
  recentConnections: z.array(RecentConnectionSchema).default([]),
});

export const MqErrorSchema = z.object({
  message: z.string(),
  completionCode: z.number().optional(),
  reasonCode: z.number().optional(),
  reasonName: z.string().optional(),
  details: z.record(z.string(), z.string()),
});

/** Main → MQ worker. */
export const WorkerRequestSchema = z.discriminatedUnion('type', [
  z.object({ id: z.number(), type: z.literal('connect'), params: ConnectionParamsSchema }),
  z.object({ id: z.number(), type: z.literal('list'), kind: ObjectKindSchema, filter: ObjectNameFilterSchema }),
  z.object({ id: z.number(), type: z.literal('describe'), kind: ObjectKindSchema, names: ObjectNamesSchema }),
  z.object({ id: z.number(), type: z.literal('disconnect') }),
]);
export type WorkerRequest = z.infer<typeof WorkerRequestSchema>;

/** MQ worker → main. */
export const WorkerReplySchema = z.discriminatedUnion('ok', [
  z.object({ id: z.number(), ok: z.literal(true), value: z.unknown() }),
  z.object({ id: z.number(), ok: z.literal(false), error: MqErrorSchema }),
]);
export type WorkerReply = z.infer<typeof WorkerReplySchema>;
