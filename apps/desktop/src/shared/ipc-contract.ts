/**
 * What the processes ask each other (ARC-030). The compiler holds every layer to it: a method of `MqxApi` without a
 * schema or a handler, and an answer of another type than promised, do not compile.
 * The preload may only import types from here: it has no use for the schemas.
 */
import type { EmptyProgress } from '@mqx/mq-core';
import type { z } from 'zod';
import type { MqxApi } from './api.ts';
import * as S from './schemas.ts';
import type { BrowseChunk, DumpProgress, MessageBody, MessageProperties, ObjectKind, ObjectRows, QueueManagerInfo, Result } from './types.ts';

/** Methods of the page that main answers; the others are subscriptions. */
type Answered = { [K in keyof MqxApi]: MqxApi[K] extends (...args: never[]) => Promise<unknown> ? K : never }[keyof MqxApi];
export type Reply<K extends Answered> = Awaited<ReturnType<MqxApi[K]>>;

/** These cannot fail and take nothing, so they have no `Result` and no schema. */
export type Question = { [K in Answered]: Reply<K> extends Result<unknown> ? never : K }[Answered];
export type Method = Exclude<Answered, Question>;

export const requests = {
  openQueueManager: S.ConnectRequestSchema,
  reconnect: S.ReconnectRequestSchema,
  cancelConnecting: S.CancelConnectingSchema,
  chooseConnectionFile: S.ConnectionFileSchema,
  listObjects: S.ListObjectsRequestSchema,
  describeObjects: S.DescribeObjectsRequestSchema,
  startBrowse: S.StartBrowseSchema,
  browseNext: S.BrowseNextSchema,
  stopBrowse: S.StopBrowseSchema,
  readMessage: S.ReadMessageSchema,
  readProperties: S.ReadPropertiesSchema,
  findQueues: S.ConnectionIdSchema,
  rememberQueue: S.OpenedQueueSchema,
  matchBodies: S.MatchBodiesSchema,
  putMessages: S.PutMessagesSchema,
  putFile: S.PutFileSchema,
  deleteMessages: S.DeleteMessagesSchema,
  forwardMessages: S.ForwardMessagesSchema,
  changeQueue: S.ChangeQueueSchema,
  emptyQueue: S.EmptyQueueSchema,
  changeChannel: S.ChangeChannelSchema,
  changeListener: S.ChangeListenerSchema,
  chooseTextFile: S.NothingSchema,
  choosePutFile: S.NothingSchema,
  chooseExportTarget: S.ChooseExportTargetSchema,
  startExport: S.StartExportSchema,
  exportMessages: S.ExportMessagesSchema,
  finishExport: S.FinishExportSchema,
  chooseDumpTarget: S.ChooseDumpTargetSchema,
  chooseDumpSource: S.NothingSchema,
  startDump: S.StartDumpSchema,
  stepDump: S.DumpJobSchema,
  stopDump: S.DumpJobSchema,
  showFile: S.ShowFileSchema,
  chooseParser: S.ChooseParserSchema,
  getQueueParser: S.QueueParserRequestSchema,
  saveParser: S.SaveParserSchema,
  closeQueueManager: S.ConnectionIdSchema,
  saveSettings: S.SettingsSchema,
  clearRecentConnections: S.NothingSchema,
  chooseMqClientFolder: S.NothingSchema,
  setUnsaved: S.UnsavedSchema,
  setReadAgain: S.ReadAgainSchema,
  setProgress: S.AppProgressSchema,
  importV1: S.ImportV1Schema,
  declineV1: S.NothingSchema,
  checkForUpdates: S.NothingSchema,
  skipVersion: S.SkipVersionSchema,
  openRelease: S.OpenReleaseSchema,
} satisfies Record<Method, z.ZodType>;

/** What the page sends, and what a handler gets once it is checked. */
export type Sent<K extends Method> = z.input<(typeof requests)[K]>;
export type Received<K extends Method> = z.output<(typeof requests)[K]>;

/** What the MQ worker answers to each request of main. */
export interface WorkerValues {
  connect: QueueManagerInfo;
  /** Null when the queue manager does not tell. */
  readCcsid: number | null;
  list: string[];
  describe: ObjectRows[ObjectKind][];
  startBrowse: number;
  browseNext: BrowseChunk;
  stopBrowse: null;
  readMessage: MessageBody | null;
  readProperties: MessageProperties | null;
  readBodies: (MessageBody | null)[];
  matchBodies: (boolean | null)[];
  putMessages: number;
  putFile: number;
  deleteMessages: number;
  forwardMessages: number;
  changeQueue: null;
  emptyQueue: EmptyProgress;
  changeChannel: null;
  changeListener: null;
  startDump: null;
  stepDump: DumpProgress;
  stopDump: DumpProgress;
  disconnect: null;
}
