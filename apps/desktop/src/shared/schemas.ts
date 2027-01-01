/** zod schemas for everything that crosses a process boundary (ARC-030, ARC-014: validate on receipt). */
import { EBCDIC_CCSIDS } from '@mqx/codepages';
import { compileTextCriterion, isPropertyValue, MAX_CCSID, MAX_SEQUENCE_NUMBER, MAX_TRANSACTION_SIZE, PERSISTENCES, PROPERTY_NAME, PROPERTY_TYPES, PUT_TYPES } from '@mqx/mq-core';
import { z } from 'zod';
import { DEFAULT_SETTINGS, MAX_BROWSE_LIMIT, validateSettings } from './settings.ts';
import type { QueueParser, RecentConnection, Settings } from './types.ts';
import { isVersion } from './versions.ts';

const mqName = z.string().max(48);

const secret = z.string().max(1024).optional();
const savedTls = {
  cipherSpec: z.string().max(32),
  keyRepository: z.string().min(1).max(256),
  certificateLabel: z.string().max(64).optional(),
  peerName: z.string().max(1024).optional(),
  fips: z.boolean().optional(),
};
const directAddress = {
  host: z.string().min(1).max(255),
  port: z.number().int().min(1).max(65535),
  channel: z.string().min(1).max(20),
  securityExit: z.object({ name: z.string().min(1).max(128), data: z.string().max(32).optional() }).optional(),
  ccdtUrl: z.undefined().optional(),
};
const ccdtAddress = { ccdtUrl: z.string().min(1).max(2048) };
const remoteOptions = { userId: z.string().max(1024).optional() };
const remoteParams = {
  kind: z.literal('remote'),
  queueManager: mqName,
  ...remoteOptions,
  password: secret,
};
const DirectParamsSchema = z.object({
  ...remoteParams,
  ...directAddress,
  tls: z.object({ ...savedTls, cipherSpec: savedTls.cipherSpec.min(1), keyRepositoryPassword: secret }).optional(),
});
const CcdtParamsSchema = z.object({ ...remoteParams, ...ccdtAddress, tls: z.object({ ...savedTls, keyRepositoryPassword: secret }).optional() });

export const ConnectionParamsSchema = z.union([z.object({ kind: z.literal('local'), queueManager: mqName }), DirectParamsSchema, CcdtParamsSchema]);

export const ObjectNameFilterSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('prefix'), prefix: mqName }),
  z.object({ kind: z.literal('static'), names: z.array(mqName.min(1)).min(1).max(10_000).readonly() }),
]);

export const ConnectRequestSchema = z.object({
  params: ConnectionParamsSchema,
  filter: ObjectNameFilterSchema,
  target: z.enum(['queueManager', 'queue']),
  useSaved: z.boolean().optional(),
  remember: z.boolean().optional(),
});
export const ReconnectRequestSchema = z.object({ connectionId: z.uuid(), password: secret, keyRepositoryPassword: secret });
export const ConnectionFileSchema = z.enum(['keyRepository', 'ccdt', 'securityExit']);
export const ConnectionIdSchema = z.string().uuid();
export const CancelConnectingSchema = ConnectionIdSchema.optional();
export const ObjectKindSchema = z.enum(['queues', 'channels', 'listeners']);
/** What the visible document can do. */
export const ReadAgainSchema = z.array(z.enum(['refresh', 'reload'])).max(2).readonly();
export const AppProgressSchema = z.union([z.number().min(0).max(1), z.literal('unknown'), z.null()]);
export const NothingSchema = z.undefined();
/** Closing the app would lose changes. */
export const UnsavedSchema = z.boolean();
/** Let the user choose the file, instead of its usual place. */
export const ImportV1Schema = z.boolean();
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

// Messages (spec 05)
const messageId = z.string().regex(/^[\da-f]{48}$/u);
const queueName = mqName.min(1);
const messageKey = { msgId: messageId, correlId: messageId, token: z.string().regex(/^[\da-f]{32}$/u).optional() };
const browseId = z.number().int().positive();
const chunkSize = z.number().int().min(1).max(1000);
/** The longest message IBM MQ allows. */
export const MAX_MESSAGE_BYTES = 104_857_600;
const maxBytes = z.number().int().min(1).max(MAX_MESSAGE_BYTES);
const validExpression = (text: string): boolean => {
  try {
    compileTextCriterion(text);
    return true;
  } catch {
    return false;
  }
};
const hexBytes = z.string().max(2000).regex(/^(?:[\da-f]{2})+$/u);
const BrowseRequestSchema = z.object({
  queue: queueName,
  criteria: z.object({
    text: z.string().max(1000).refine(validExpression, 'Invalid regular expression').optional(),
    hex: z.object({ in: z.enum(['msgId', 'correlId', 'groupId', 'data']), digits: hexBytes }).optional(),
    priority: z.number().int().min(0).max(9).optional(),
    from: z.number().optional(),
    before: z.number().optional(),
  }),
  after: z.object({ ...messageKey, index: z.number().int().positive() }).optional(),
});
export const StartBrowseSchema = z.object({ connectionId: ConnectionIdSchema, request: BrowseRequestSchema });
export const BrowseNextSchema = z.object({ connectionId: ConnectionIdSchema, browseId, max: chunkSize });
export const StopBrowseSchema = z.object({ connectionId: ConnectionIdSchema, browseId });
export const ReadMessageSchema = z.object({ connectionId: ConnectionIdSchema, queue: queueName, key: z.object(messageKey), maxBytes });
export const ReadPropertiesSchema = ReadMessageSchema.omit({ maxBytes: true });

/** Larger lists are sent in chunks, so the page can show progress and stop. */
export const MAX_KEYS = 200;
const messageKeys = z.array(z.object(messageKey)).min(1);
const someKeys = messageKeys.max(MAX_KEYS);
const expression = z.string().min(1).max(1000).refine(validExpression, 'Invalid regular expression');
const bodyCriterion = z.union([z.strictObject({ text: expression }), z.strictObject({ hex: hexBytes })]);
const putOptions = {
  queue: queueName,
  priority: z.number().int().min(0).max(9),
  ccsid: z.number().int().positive(),
  correlId: messageId.optional(),
  format: z.string().regex(/^[ -~]{0,8}$/u).optional(),
  persistence: z.enum(PERSISTENCES).optional(),
  expiry: z.number().int().min(1).max(999_999_999).optional(),
  type: z.enum(PUT_TYPES).optional(),
  replyToQueue: mqName.optional(),
  replyToQueueManager: mqName.optional(),
  properties: z
    .array(z.object({ name: z.string().max(200).regex(PROPERTY_NAME), type: z.enum(PROPERTY_TYPES), value: z.string().max(100_000) }).refine((p) => isPropertyValue(p.type, p.value)))
    .max(200)
    .optional(),
};
const PutRequestSchema = z.object({ ...putOptions, texts: z.array(z.string().max(MAX_MESSAGE_BYTES)).min(1).max(MAX_KEYS) });
const PutFileRequestSchema = z.object({ ...putOptions, asText: z.boolean() });
const onConnection = { connectionId: ConnectionIdSchema };
export const OpenedQueueSchema = z.object({ ...onConnection, queue: queueName });
export const MatchBodiesSchema = z.object({ ...onConnection, queue: queueName, keys: someKeys, criterion: bodyCriterion });
export const PutMessagesSchema = z.object({ ...onConnection, request: PutRequestSchema });
export const PutFileSchema = z.object({ ...onConnection, fileId: z.uuid(), request: PutFileRequestSchema });
export const DeleteMessagesSchema = z.object({ ...onConnection, queue: queueName, keys: someKeys });
export const ForwardMessagesSchema = z.object({ ...onConnection, queue: queueName, keys: someKeys, destination: queueName, copy: z.boolean() });

// Admin actions (spec 04 §2.3, §3.3, §4.2), one object per call
const objectName = mqName.min(1);
const QueueChangeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.enum(['get', 'put']), inhibited: z.boolean() }),
  z.object({ type: z.literal('truncate') }),
]);
const ChannelChangeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start') }),
  z.object({ type: z.literal('stop'), mode: z.enum(['quiesce', 'force', 'terminate']), inactive: z.boolean() }),
  z.object({ type: z.literal('reset'), sequenceNumber: z.number().int().min(1).max(MAX_SEQUENCE_NUMBER) }),
  z.object({ type: z.literal('resolve'), action: z.enum(['commit', 'backout']) }),
]);
const ListenerChangeSchema = z.object({ type: z.enum(['start', 'stop']) });
export const ChangeQueueSchema = z.object({ ...onConnection, name: objectName, change: QueueChangeSchema });
export const EmptyQueueSchema = z.object({ ...onConnection, name: objectName });
export const ChangeChannelSchema = z.object({ ...onConnection, name: objectName, change: ChannelChangeSchema });
export const ChangeListenerSchema = z.object({ ...onConnection, name: objectName, change: ListenerChangeSchema });

const exportId = z.string().uuid();
export const ChooseExportTargetSchema = z.object({ suggestedName: z.string().max(200) });
export const StartExportSchema = z.object({ fileId: z.string().uuid(), includeHex: z.boolean() });
export const ExportMessagesSchema = z.object({
  ...onConnection,
  exportId,
  queue: queueName,
  messages: z
    .array(
      z.object({
        ...messageKey,
        index: z.number().int().positive(),
        groupId: messageId,
        putTime: z.number().optional(),
        length: z.number().int().min(0),
        format: z.string().max(8),
        priority: z.number().int(),
        ccsid: z.number().int(),
        encoding: z.number().int(),
        sequence: z.number().int(),
      }),
    )
    .min(1)
    .max(MAX_KEYS),
});
export const FinishExportSchema = z.object({ exportId, save: z.boolean() });

// Dumps (spec 06)
const transactionSize = z.number().int().min(1).max(MAX_TRANSACTION_SIZE).optional();
const idCcsid = z
  .number()
  .refine((n) => EBCDIC_CCSIDS.includes(n), 'Not an EBCDIC CCSID')
  .optional();
const MAX_INT = 2 ** 31 - 1;
const UnloadFilterSchema = z.object({ correlId: messageId.optional(), groupId: messageId.optional() });
const UnloadOptionsSchema = z.object({
  remove: z.boolean(),
  transactionSize,
  convert: z.object({ ccsid: z.number().int().min(0).max(MAX_CCSID), encoding: z.number().int().min(0).max(MAX_INT) }).optional(),
  header: z.boolean(),
  messageIndex: z.boolean(),
  descriptor: z.boolean(),
  asciiColumn: z.boolean(),
  asciiFile: z.boolean(),
  idCcsid,
});
const LoadOptionsSchema = z.object({ context: z.enum(['all', 'identity', 'default', 'none']), transactionSize, idCcsid });
/** `file` is an id for the page and a path for the worker. */
const dumpRequest = <F extends z.ZodRawShape>(file: F) =>
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('unload'), queue: queueName, keys: messageKeys.max(MAX_BROWSE_LIMIT).optional(), filter: UnloadFilterSchema.optional(), options: UnloadOptionsSchema, ...file }),
    z.object({ type: z.literal('load'), queue: queueName, options: LoadOptionsSchema, ...file }),
    z.object({ type: z.literal('check'), ...file }),
  ]);
/** A dump file or an export. */
export const ShowFileSchema = z.uuid();
const jobId = z.string().uuid();
export const ChooseDumpTargetSchema = z.object({ suggestedName: z.string().max(200) });
export const StartDumpSchema = z.object({ ...onConnection, request: dumpRequest({ fileId: z.string().uuid() }) });
export const DumpJobSchema = z.object({ ...onConnection, jobId });

// Message parser (spec 07)
export const MAX_PARSER_CHARS = 5_000_000;
export const ChooseParserSchema = z.object({ ...onConnection, queue: queueName }).optional();
export const QueueParserRequestSchema = z.object({ ...onConnection, queue: queueName });
export const SaveParserSchema = z.object({ suggestedName: z.string().min(1).max(200), text: z.string().max(MAX_PARSER_CHARS) });
export const QueueParserSchema = z.object({ queueManagerId: z.string(), queue: queueName, path: z.string().min(1) }) satisfies z.ZodType<QueueParser>;

const ClientChoiceSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('auto') }),
  z.object({ mode: z.literal('installed') }),
  z.object({ mode: z.literal('custom'), path: z.string().max(4096) }),
]);

/** Types here, limits in validateSettings, so the form and the store apply the same rules. */
export const SettingsSchema = z
  .object({
    autoRefreshInterval: z.number().default(DEFAULT_SETTINGS.autoRefreshInterval),
    defaultPort: z.number().default(DEFAULT_SETTINGS.defaultPort),
    defaultChannel: z.string().default(DEFAULT_SETTINGS.defaultChannel),
    depthWarningThreshold: z.string().default(DEFAULT_SETTINGS.depthWarningThreshold),
    maxRecentConnections: z.number().default(DEFAULT_SETTINGS.maxRecentConnections),
    browseLimit: z.number().default(DEFAULT_SETTINGS.browseLimit),
    ebcdicCodePage: z.string().default(DEFAULT_SETTINGS.ebcdicCodePage),
    putPriority: z.number().default(DEFAULT_SETTINGS.putPriority),
    connectTimeout: z.number().default(DEFAULT_SETTINGS.connectTimeout),
    avoidPcf: z.boolean().default(DEFAULT_SETTINGS.avoidPcf),
    mqClient: ClientChoiceSchema.default(DEFAULT_SETTINGS.mqClient),
    theme: ThemeSchema.default(DEFAULT_SETTINGS.theme),
    checkForUpdates: z.boolean().default(DEFAULT_SETTINGS.checkForUpdates),
    prereleases: z.boolean().optional(),
    messageColumns: z.array(z.string().max(40)).max(100).default(DEFAULT_SETTINGS.messageColumns),
  })
  .refine((s) => Object.keys(validateSettings(s)).length === 0, 'Invalid settings') satisfies z.ZodType<Settings>;

const recentBase = {
  id: z.string().min(1),
  queueManager: mqName,
  filter: z.union([z.strictObject({ prefix: mqName }), z.strictObject({ queues: z.array(mqName.min(1)).min(1) })]),
  lastUsed: z.string(),
};
const savedRemote = { ...remoteOptions, tls: z.object(savedTls).optional() };
const savedDirect = { ...recentBase, ...savedRemote, ...directAddress };
const savedCcdt = { ...recentBase, ...savedRemote, ...ccdtAddress };
export const RecentConnectionSchema = z.union([
  z.object({ ...recentBase, kind: z.literal('localManager') }),
  z.object({ ...recentBase, kind: z.literal('localQueue'), queue: queueName }),
  z.object({ ...savedDirect, kind: z.literal('remoteManager') }),
  z.object({ ...savedDirect, kind: z.literal('remoteQueue'), queue: queueName }),
  z.object({ ...savedCcdt, kind: z.literal('remoteManager') }),
  z.object({ ...savedCcdt, kind: z.literal('remoteQueue'), queue: queueName }),
]) satisfies z.ZodType<RecentConnection>;

/** What is known about new versions (UI-080). */
const UpdatesSchema = z.object({
  checkedAt: z.string().optional(),
  /** Newer than the version that looked, pre-releases included. */
  found: z.array(z.string()).default([]),
  skipped: z.string().optional(),
});
export type KnownUpdates = z.output<typeof UpdatesSchema>;

/** versions.json of the website (ARC-042). */
export const VersionsFileSchema = z.object({ versions: z.array(z.string()) });

const VersionSchema = z.string().refine(isVersion);
export const SkipVersionSchema = VersionSchema;
export const OpenReleaseSchema = z.object({ version: VersionSchema, part: z.enum(['notes', 'installer']) });

/** settings.json (SET-010). */
export const SettingsFileSchema = z.object({
  schemaVersion: z.literal(1),
  settings: SettingsSchema,
  recentConnections: z.array(RecentConnectionSchema).default([]),
  queueParsers: z.array(QueueParserSchema).default([]),
  v1Offered: z.boolean().default(false),
  updates: UpdatesSchema.default({ found: [] }),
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
  z.object({ id: z.number(), type: z.literal('connect'), params: ConnectionParamsSchema, avoidPcf: z.boolean() }),
  z.object({ id: z.number(), type: z.literal('readCcsid') }),
  z.object({ id: z.number(), type: z.literal('list'), kind: ObjectKindSchema, filter: ObjectNameFilterSchema }),
  z.object({ id: z.number(), type: z.literal('describe'), kind: ObjectKindSchema, names: ObjectNamesSchema }),
  z.object({ id: z.number(), type: z.literal('startBrowse'), request: BrowseRequestSchema }),
  z.object({ id: z.number(), type: z.literal('browseNext'), browseId, max: chunkSize }),
  z.object({ id: z.number(), type: z.literal('stopBrowse'), browseId }),
  z.object({ id: z.number(), type: z.literal('readMessage'), queue: queueName, key: z.object(messageKey), maxBytes }),
  z.object({ id: z.number(), type: z.literal('readProperties'), queue: queueName, key: z.object(messageKey) }),
  z.object({ id: z.number(), type: z.literal('readBodies'), queue: queueName, keys: someKeys }),
  z.object({ id: z.number(), type: z.literal('matchBodies'), queue: queueName, keys: someKeys, criterion: bodyCriterion }),
  z.object({ id: z.number(), type: z.literal('putMessages'), request: PutRequestSchema }),
  z.object({ id: z.number(), type: z.literal('putFile'), path: z.string().min(1), request: PutFileRequestSchema }),
  z.object({ id: z.number(), type: z.literal('deleteMessages'), queue: queueName, keys: someKeys }),
  z.object({ id: z.number(), type: z.literal('forwardMessages'), queue: queueName, keys: someKeys, destination: queueName, copy: z.boolean() }),
  z.object({ id: z.number(), type: z.literal('changeQueue'), name: objectName, change: QueueChangeSchema }),
  z.object({ id: z.number(), type: z.literal('emptyQueue'), name: objectName }),
  z.object({ id: z.number(), type: z.literal('changeChannel'), name: objectName, change: ChannelChangeSchema }),
  z.object({ id: z.number(), type: z.literal('changeListener'), name: objectName, change: ListenerChangeSchema }),
  z.object({ id: z.number(), type: z.literal('startDump'), jobId, request: dumpRequest({ path: z.string().min(1) }) }),
  z.object({ id: z.number(), type: z.literal('stepDump'), jobId }),
  z.object({ id: z.number(), type: z.literal('stopDump'), jobId }),
  z.object({ id: z.number(), type: z.literal('disconnect') }),
]);
export type WorkerRequest = z.infer<typeof WorkerRequestSchema>;

/** MQ worker → main. */
export const WorkerReplySchema = z.discriminatedUnion('ok', [
  z.object({ id: z.number(), ok: z.literal(true), value: z.unknown() }),
  z.object({ id: z.number(), ok: z.literal(false), error: MqErrorSchema }),
]);
export type WorkerReply = z.infer<typeof WorkerReplySchema>;
