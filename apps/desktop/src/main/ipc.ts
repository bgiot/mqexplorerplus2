/** What the page can ask (ARC-030): every request is checked here and passed on to the module that handles it. */
import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import type { z } from 'zod';
import { formatMqError, NO_FILTER } from '@mqx/mq-core';
import { Channels } from '../shared/channels.ts';
import { requests, type Method, type Question, type Received, type Reply } from '../shared/ipc-contract.ts';
import type { Result } from '../shared/types.ts';
import type { AppSettings } from './app-settings.ts';
import type { Connections } from './connections.ts';
import type { Files } from './files.ts';
import type { AppWindow } from './main-window.ts';
import { done, fail } from './result.ts';
import { assertTrustedSender } from './security.ts';
import type { Updates } from './updates.ts';

type Handlers = { [K in Method]: (request: Received<K>) => Promise<Reply<K>> };
type Answers = { [K in Question]: () => Reply<K> | Promise<Reply<K>> };

/** `origin`: where the pages of the app come from. */
export function registerHandlers(origin: string, { settings, connections, files, updates, appWindow }: { settings: AppSettings; connections: Connections; files: Files; updates: Updates; appWindow: AppWindow }): void {
  const answers: Answers = {
    getStatus: settings.status,
    getSettings: settings.state,
  };
  const handlers: Handlers = {
    openQueueManager: connections.open,
    reconnect: connections.reconnect,
    cancelConnecting: connections.cancelConnecting,
    chooseConnectionFile: connections.chooseConnectionFile,
    setReadAgain: (can) => {
      settings.setReadAgain(can);
      return Promise.resolve(done);
    },
    setProgress: (progress) => {
      appWindow.setProgress(progress);
      return Promise.resolve(done);
    },
    setUnsaved: (value) => {
      appWindow.setUnsaved(value);
      return Promise.resolve(done);
    },
    importV1: settings.importV1,
    declineV1: settings.declineV1,
    checkForUpdates: updates.check,
    skipVersion: updates.skip,
    openRelease: updates.openRelease,
    listObjects: (r) => connections.listObjects(r.connectionId, r.kind),
    describeObjects: (r) => connections.ask(r.connectionId, { type: 'describe', kind: r.kind, names: r.names }),
    startBrowse: (r) => connections.ask(r.connectionId, { type: 'startBrowse', request: r.request }),
    browseNext: (r) => connections.ask(r.connectionId, { type: 'browseNext', browseId: r.browseId, max: r.max }),
    stopBrowse: (r) => connections.ask(r.connectionId, { type: 'stopBrowse', browseId: r.browseId }),
    readMessage: (r) => connections.ask(r.connectionId, { type: 'readMessage', queue: r.queue, key: r.key, maxBytes: r.maxBytes }),
    readProperties: (r) => connections.ask(r.connectionId, { type: 'readProperties', queue: r.queue, key: r.key }),
    findQueues: (id) => connections.ask(id, { type: 'list', kind: 'queues', filter: NO_FILTER }),
    rememberQueue: (r) => connections.rememberQueue(r.connectionId, r.queue),
    matchBodies: ({ connectionId, ...r }) => connections.ask(connectionId, { type: 'matchBodies', ...r }),
    putMessages: (r) => connections.ask(r.connectionId, { type: 'putMessages', request: r.request }),
    deleteMessages: ({ connectionId, ...r }) => connections.ask(connectionId, { type: 'deleteMessages', ...r }),
    putFile: (r) => files.putFile(r.connectionId, r.fileId, r.request),
    forwardMessages: ({ connectionId, ...r }) => connections.ask(connectionId, { type: 'forwardMessages', ...r }),
    changeQueue: ({ connectionId, ...r }) => connections.ask(connectionId, { type: 'changeQueue', ...r }),
    emptyQueue: ({ connectionId, ...r }) => connections.ask(connectionId, { type: 'emptyQueue', ...r }),
    changeChannel: ({ connectionId, ...r }) => connections.ask(connectionId, { type: 'changeChannel', ...r }),
    changeListener: ({ connectionId, ...r }) => connections.ask(connectionId, { type: 'changeListener', ...r }),
    choosePutFile: files.choosePutFile,
    chooseTextFile: files.chooseTextFile,
    chooseExportTarget: (r) => files.chooseExportTarget(r.suggestedName),
    startExport: (r) => files.startExport(r.fileId, r.includeHex),
    exportMessages: (r) => files.exportMessages(r.exportId, r.connectionId, r.queue, r.messages),
    finishExport: (r) => files.finishExport(r.exportId, r.save),
    chooseDumpTarget: (r) => files.chooseDumpTarget(r.suggestedName),
    chooseDumpSource: files.chooseDumpSource,
    startDump: (r) => files.startDump(r.connectionId, r.request),
    stepDump: (r) => connections.ask(r.connectionId, { type: 'stepDump', jobId: r.jobId }),
    stopDump: (r) => connections.ask(r.connectionId, { type: 'stopDump', jobId: r.jobId }),
    showFile: files.showFile,
    chooseParser: files.chooseParser,
    getQueueParser: (r) => files.getQueueParser(r.connectionId, r.queue),
    saveParser: (r) => files.saveParser(r.suggestedName, r.text),
    closeQueueManager: connections.close,
    saveSettings: settings.save,
    clearRecentConnections: settings.clearRecentConnections,
    chooseMqClientFolder: settings.chooseMqClientFolder,
  };

  for (const question of Object.keys(answers) as Question[]) {
    ipcMain.handle(Channels[question], (event) => {
      assertTrustedSender(event, origin);
      return answers[question]();
    });
  }
  for (const method of Object.keys(handlers) as Method[]) handle(origin, method, handlers[method]);
}

/** Registers an IPC handler that checks the sender and validates input before running (ARC-014, ARC-030). */
function handle<K extends Method>(origin: string, method: K, fn: Handlers[K]): void {
  const channel = Channels[method];
  const schema: z.ZodType = requests[method];
  ipcMain.handle(channel, async (event: IpcMainInvokeEvent, raw: unknown): Promise<Result<unknown>> => {
    assertTrustedSender(event, origin);
    const parsed = schema.safeParse(raw);
    if (!parsed.success) return fail('Invalid request');
    try {
      const result: Result<unknown> = await fn(parsed.data as Received<K>);
      if (!result.ok) console.error(`${channel}: ${formatMqError(result.error)} ${JSON.stringify(result.error.details)}`); // NFR-031
      return result;
    } catch (e) {
      console.error(`IPC ${channel} failed`, e instanceof Error ? e.message : e);
      return fail('Unexpected error');
    }
  });
}
