/** What the page can ask (ARC-030): every request is checked here and passed on to the module that handles it. */
import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';
import { formatMqError, NO_FILTER, type EmptyProgress } from '@mqx/mq-core';
import { Channels } from '../shared/channels.ts';
import {
  BrowseNextSchema,
  ConnectionIdSchema,
  ChangeChannelSchema,
  ChangeListenerSchema,
  ChangeQueueSchema,
  ChooseDumpTargetSchema,
  ChooseParserSchema,
  ConnectionFileSchema,
  ConnectRequestSchema,
  DeleteMessagesSchema,
  DescribeObjectsRequestSchema,
  DumpJobSchema,
  EmptyQueueSchema,
  ExportMessagesSchema,
  FinishExportSchema,
  ForwardMessagesSchema,
  ListObjectsRequestSchema,
  MatchBodiesSchema,
  OpenedQueueSchema,
  AppProgressSchema,
  ReadAgainSchema,
  PutFileSchema,
  PutMessagesSchema,
  QueueParserRequestSchema,
  ReadMessageSchema,
  ReadPropertiesSchema,
  SaveParserSchema,
  SettingsSchema,
  StartBrowseSchema,
  ShowFileSchema,
  StartDumpSchema,
  StartExportSchema,
  StopBrowseSchema,
} from '../shared/schemas.ts';
import type { AppStatus, BrowseChunk, DumpProgress, MessageBody, MessageProperties, ObjectKind, ObjectRows, Result } from '../shared/types.ts';
import type { AppSettings } from './app-settings.ts';
import type { Connections } from './connections.ts';
import type { Files } from './files.ts';
import type { AppWindow } from './main-window.ts';
import { done, fail } from './result.ts';
import { assertTrustedSender } from './security.ts';

/** `origin`: where the pages of the app come from. */
export function registerHandlers(origin: string, { settings, connections, files, appWindow }: { settings: AppSettings; connections: Connections; files: Files; appWindow: AppWindow }): void {
  /** Registers an IPC handler that checks the sender and validates input before running (ARC-014, ARC-030). */
  function handle<S extends z.ZodType, T>(
    channel: string,
    schema: S,
    fn: (input: z.infer<S>) => Promise<Result<T>>,
  ): void {
    ipcMain.handle(channel, async (event: IpcMainInvokeEvent, raw: unknown): Promise<Result<T>> => {
      assertTrustedSender(event, origin);
      const parsed = schema.safeParse(raw);
      if (!parsed.success) return fail('Invalid request');
      try {
        const result = await fn(parsed.data);
        if (!result.ok) console.error(`${channel}: ${formatMqError(result.error)} ${JSON.stringify(result.error.details)}`); // NFR-031
        return result;
      } catch (e) {
        console.error(`IPC ${channel} failed`, e instanceof Error ? e.message : e);
        return fail('Unexpected error');
      }
    });
  }

  ipcMain.handle(Channels.getStatus, (event): Promise<AppStatus> => {
    assertTrustedSender(event, origin);
    return settings.status();
  });
  handle(Channels.openQueueManager, ConnectRequestSchema, connections.open);
  handle(Channels.chooseConnectionFile, ConnectionFileSchema, connections.chooseConnectionFile);
  handle(Channels.setReadAgain, ReadAgainSchema, (can) => {
    settings.setReadAgain(can);
    return Promise.resolve(done);
  });
  handle(Channels.setProgress, AppProgressSchema, (progress) => {
    appWindow.setProgress(progress);
    return Promise.resolve(done);
  });
  handle(Channels.setUnsaved, z.boolean(), (value) => {
    appWindow.setUnsaved(value);
    return Promise.resolve(done);
  });
  handle(Channels.importV1, z.boolean(), settings.importV1);
  handle(Channels.declineV1, z.undefined(), settings.declineV1);
  handle(Channels.listObjects, ListObjectsRequestSchema, (r) => connections.listObjects(r.connectionId, r.kind));
  handle(Channels.describeObjects, DescribeObjectsRequestSchema, (r) =>
    connections.ask<ObjectRows[ObjectKind][]>(r.connectionId, { type: 'describe', kind: r.kind, names: r.names }),
  );
  handle(Channels.startBrowse, StartBrowseSchema, (r) => connections.ask<number>(r.connectionId, { type: 'startBrowse', request: r.request }));
  handle(Channels.browseNext, BrowseNextSchema, (r) =>
    connections.ask<BrowseChunk>(r.connectionId, { type: 'browseNext', browseId: r.browseId, max: r.max }),
  );
  handle(Channels.stopBrowse, StopBrowseSchema, (r) => connections.ask<null>(r.connectionId, { type: 'stopBrowse', browseId: r.browseId }));
  handle(Channels.readMessage, ReadMessageSchema, (r) =>
    connections.ask<MessageBody | null>(r.connectionId, { type: 'readMessage', queue: r.queue, key: r.key, maxBytes: r.maxBytes }),
  );
  handle(Channels.readProperties, ReadPropertiesSchema, (r) =>
    connections.ask<MessageProperties | null>(r.connectionId, { type: 'readProperties', queue: r.queue, key: r.key }),
  );
  handle(Channels.findQueues, ConnectionIdSchema, (id) => connections.ask<string[]>(id, { type: 'list', kind: 'queues', filter: NO_FILTER }));
  handle(Channels.rememberQueue, OpenedQueueSchema, (r) => connections.rememberQueue(r.connectionId, r.queue));
  handle(Channels.matchBodies, MatchBodiesSchema, ({ connectionId, ...r }) => connections.ask<(boolean | null)[]>(connectionId, { type: 'matchBodies', ...r }));
  handle(Channels.putMessages, PutMessagesSchema, (r) => connections.ask<number>(r.connectionId, { type: 'putMessages', request: r.request }));
  handle(Channels.deleteMessages, DeleteMessagesSchema, ({ connectionId, ...r }) => connections.ask<number>(connectionId, { type: 'deleteMessages', ...r }));
  handle(Channels.putFile, PutFileSchema, (r) => files.putFile(r.connectionId, r.fileId, r.request));
  handle(Channels.forwardMessages, ForwardMessagesSchema, ({ connectionId, ...r }) => connections.ask<number>(connectionId, { type: 'forwardMessages', ...r }));
  handle(Channels.changeQueue, ChangeQueueSchema, ({ connectionId, ...r }) => connections.ask<null>(connectionId, { type: 'changeQueue', ...r }));
  handle(Channels.emptyQueue, EmptyQueueSchema, ({ connectionId, ...r }) => connections.ask<EmptyProgress>(connectionId, { type: 'emptyQueue', ...r }));
  handle(Channels.changeChannel, ChangeChannelSchema, ({ connectionId, ...r }) => connections.ask<null>(connectionId, { type: 'changeChannel', ...r }));
  handle(Channels.changeListener, ChangeListenerSchema, ({ connectionId, ...r }) => connections.ask<null>(connectionId, { type: 'changeListener', ...r }));
  handle(Channels.choosePutFile, z.undefined(), files.choosePutFile);
  handle(Channels.chooseTextFile, z.undefined(), files.chooseTextFile);
  handle(Channels.startExport, StartExportSchema, (r) => files.startExport(r.suggestedName, r.includeHex));
  handle(Channels.exportMessages, ExportMessagesSchema, (r) => files.exportMessages(r.exportId, r.connectionId, r.queue, r.messages));
  handle(Channels.finishExport, FinishExportSchema, (r) => files.finishExport(r.exportId, r.save));
  handle(Channels.chooseDumpTarget, ChooseDumpTargetSchema, (r) => files.chooseDumpTarget(r.suggestedName));
  handle(Channels.chooseDumpSource, z.undefined(), files.chooseDumpSource);
  handle(Channels.startDump, StartDumpSchema, (r) => files.startDump(r.connectionId, r.request));
  handle(Channels.stepDump, DumpJobSchema, (r) => connections.ask<DumpProgress>(r.connectionId, { type: 'stepDump', jobId: r.jobId }));
  handle(Channels.stopDump, DumpJobSchema, (r) => connections.ask<DumpProgress>(r.connectionId, { type: 'stopDump', jobId: r.jobId }));
  handle(Channels.showFile, ShowFileSchema, files.showFile);
  handle(Channels.chooseParser, ChooseParserSchema, files.chooseParser);
  handle(Channels.getQueueParser, QueueParserRequestSchema, (r) => files.getQueueParser(r.connectionId, r.queue));
  handle(Channels.saveParser, SaveParserSchema, (r) => files.saveParser(r.suggestedName, r.text));
  handle(Channels.closeQueueManager, ConnectionIdSchema, connections.close);
  ipcMain.handle(Channels.getSettings, (event) => {
    assertTrustedSender(event, origin);
    return settings.state();
  });
  handle(Channels.saveSettings, SettingsSchema, settings.save);
  handle(Channels.clearRecentConnections, z.undefined(), settings.clearRecentConnections);
  handle(Channels.chooseMqClientFolder, z.undefined(), settings.chooseMqClientFolder);
}
