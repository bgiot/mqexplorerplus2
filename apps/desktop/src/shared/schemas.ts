/** zod schemas for everything that crosses a process boundary (ARC-030, ARC-014: validate on receipt). */
import { z } from 'zod';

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
