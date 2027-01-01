/**
 * Sandboxed preload (ARC-014): exposes the narrow `window.mqx` API and nothing else.
 * No business logic here; main validates every call.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { MqxApi } from '../shared/api.ts';
import { Channels } from '../shared/channels.ts';
import type { Method, Question, Reply, Sent } from '../shared/ipc-contract.ts';
import type { ObjectKind, ObjectRows, Result } from '../shared/types.ts';

/** Events come from main only. The page gets the payload, never the IpcRendererEvent. */
function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, payload: T): void => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

const invoke = <K extends Method>(method: K, request: Sent<K>): Promise<Reply<K>> => ipcRenderer.invoke(Channels[method], request);
const ask = <K extends Question>(question: K): Promise<Reply<K>> => ipcRenderer.invoke(Channels[question]);

const api: MqxApi = {
  getStatus: () => ask('getStatus'),
  openQueueManager: (request) => invoke('openQueueManager', request),
  reconnect: (request) => invoke('reconnect', request),
  cancelConnecting: (connectionId) => invoke('cancelConnecting', connectionId),
  chooseConnectionFile: (kind) => invoke('chooseConnectionFile', kind),
  listObjects: (connectionId, kind) => invoke('listObjects', { connectionId, kind }),
  // The rows are of the kind that was asked for, which the contract cannot say.
  describeObjects: <K extends ObjectKind>(connectionId: string, kind: K, names: string[]) =>
    invoke('describeObjects', { connectionId, kind, names }) as Promise<Result<ObjectRows[K][]>>,
  startBrowse: (connectionId, request) => invoke('startBrowse', { connectionId, request }),
  browseNext: (connectionId, browseId, max) => invoke('browseNext', { connectionId, browseId, max }),
  stopBrowse: (connectionId, browseId) => invoke('stopBrowse', { connectionId, browseId }),
  readMessage: (connectionId, queue, key, maxBytes) => invoke('readMessage', { connectionId, queue, key, maxBytes }),
  readProperties: (connectionId, queue, key) => invoke('readProperties', { connectionId, queue, key }),
  findQueues: (connectionId) => invoke('findQueues', connectionId),
  rememberQueue: (connectionId, queue) => invoke('rememberQueue', { connectionId, queue }),
  matchBodies: (connectionId, queue, keys, criterion) => invoke('matchBodies', { connectionId, queue, keys, criterion }),
  putFile: (connectionId, fileId, request) => invoke('putFile', { connectionId, fileId, request }),
  putMessages: (connectionId, request) => invoke('putMessages', { connectionId, request }),
  deleteMessages: (connectionId, queue, keys) => invoke('deleteMessages', { connectionId, queue, keys }),
  forwardMessages: (connectionId, queue, keys, destination, copy) =>
    invoke('forwardMessages', { connectionId, queue, keys, destination, copy }),
  changeQueue: (connectionId, name, change) => invoke('changeQueue', { connectionId, name, change }),
  emptyQueue: (connectionId, name) => invoke('emptyQueue', { connectionId, name }),
  changeChannel: (connectionId, name, change) => invoke('changeChannel', { connectionId, name, change }),
  changeListener: (connectionId, name, change) => invoke('changeListener', { connectionId, name, change }),
  choosePutFile: () => invoke('choosePutFile', undefined),
  chooseTextFile: () => invoke('chooseTextFile', undefined),
  chooseExportTarget: (suggestedName) => invoke('chooseExportTarget', { suggestedName }),
  startExport: (fileId, includeHex) => invoke('startExport', { fileId, includeHex }),
  exportMessages: (exportId, connectionId, queue, messages) =>
    invoke('exportMessages', { exportId, connectionId, queue, messages }),
  finishExport: (exportId, save) => invoke('finishExport', { exportId, save }),
  chooseDumpTarget: (suggestedName) => invoke('chooseDumpTarget', { suggestedName }),
  chooseDumpSource: () => invoke('chooseDumpSource', undefined),
  startDump: (connectionId, request) => invoke('startDump', { connectionId, request }),
  stepDump: (connectionId, jobId) => invoke('stepDump', { connectionId, jobId }),
  stopDump: (connectionId, jobId) => invoke('stopDump', { connectionId, jobId }),
  showFile: (fileId) => invoke('showFile', fileId),
  chooseParser: (target) => invoke('chooseParser', target),
  getQueueParser: (connectionId, queue) => invoke('getQueueParser', { connectionId, queue }),
  saveParser: (suggestedName, text) => invoke('saveParser', { suggestedName, text }),
  closeQueueManager: (connectionId) => invoke('closeQueueManager', connectionId),
  getSettings: () => ask('getSettings'),
  saveSettings: (settings) => invoke('saveSettings', settings),
  clearRecentConnections: () => invoke('clearRecentConnections', undefined),
  chooseMqClientFolder: () => invoke('chooseMqClientFolder', undefined),
  setUnsaved: (unsaved) => invoke('setUnsaved', unsaved),
  setReadAgain: (can) => invoke('setReadAgain', can),
  setProgress: (progress) => invoke('setProgress', progress),
  importV1: (choose) => invoke('importV1', choose),
  declineV1: () => invoke('declineV1', undefined),
  checkForUpdates: () => invoke('checkForUpdates', undefined),
  skipVersion: (version) => invoke('skipVersion', version),
  openRelease: (version, part) => invoke('openRelease', { version, part }),
  onConnectionLost: (listener) => subscribe(Channels.connectionLost, listener),
  onSettingsChanged: (listener) => subscribe(Channels.settingsChanged, listener),
  onMenuCommand: (listener) => subscribe(Channels.menuCommand, listener),
};

contextBridge.exposeInMainWorld('mqx', api);
