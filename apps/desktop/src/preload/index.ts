/**
 * Sandboxed preload (ARC-014): exposes the narrow `window.mqx` API and nothing else.
 * No business logic here; main validates every call.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { MqxApi } from '../shared/api.ts';
import { Channels } from '../shared/channels.ts';

/** Events come from main only. The page gets the payload, never the IpcRendererEvent. */
function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, payload: T): void => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

const api: MqxApi = {
  getStatus: () => ipcRenderer.invoke(Channels.getStatus),
  openQueueManager: (request) => ipcRenderer.invoke(Channels.openQueueManager, request),
  chooseConnectionFile: (kind) => ipcRenderer.invoke(Channels.chooseConnectionFile, kind),
  listObjects: (connectionId, kind) => ipcRenderer.invoke(Channels.listObjects, { connectionId, kind }),
  describeObjects: (connectionId, kind, names) => ipcRenderer.invoke(Channels.describeObjects, { connectionId, kind, names }),
  startBrowse: (connectionId, request) => ipcRenderer.invoke(Channels.startBrowse, { connectionId, request }),
  browseNext: (connectionId, browseId, max) => ipcRenderer.invoke(Channels.browseNext, { connectionId, browseId, max }),
  stopBrowse: (connectionId, browseId) => ipcRenderer.invoke(Channels.stopBrowse, { connectionId, browseId }),
  readMessage: (connectionId, queue, key, maxBytes) => ipcRenderer.invoke(Channels.readMessage, { connectionId, queue, key, maxBytes }),
  readProperties: (connectionId, queue, key) => ipcRenderer.invoke(Channels.readProperties, { connectionId, queue, key }),
  findQueues: (connectionId) => ipcRenderer.invoke(Channels.findQueues, connectionId),
  rememberQueue: (connectionId, queue) => ipcRenderer.invoke(Channels.rememberQueue, { connectionId, queue }),
  matchBodies: (connectionId, queue, keys, criterion) => ipcRenderer.invoke(Channels.matchBodies, { connectionId, queue, keys, criterion }),
  putFile: (connectionId, fileId, request) => ipcRenderer.invoke(Channels.putFile, { connectionId, fileId, request }),
  putMessages: (connectionId, request) => ipcRenderer.invoke(Channels.putMessages, { connectionId, request }),
  deleteMessages: (connectionId, queue, keys) => ipcRenderer.invoke(Channels.deleteMessages, { connectionId, queue, keys }),
  forwardMessages: (connectionId, queue, keys, destination, copy) =>
    ipcRenderer.invoke(Channels.forwardMessages, { connectionId, queue, keys, destination, copy }),
  changeQueue: (connectionId, name, change) => ipcRenderer.invoke(Channels.changeQueue, { connectionId, name, change }),
  emptyQueue: (connectionId, name) => ipcRenderer.invoke(Channels.emptyQueue, { connectionId, name }),
  changeChannel: (connectionId, name, change) => ipcRenderer.invoke(Channels.changeChannel, { connectionId, name, change }),
  changeListener: (connectionId, name, change) => ipcRenderer.invoke(Channels.changeListener, { connectionId, name, change }),
  choosePutFile: () => ipcRenderer.invoke(Channels.choosePutFile),
  chooseTextFile: () => ipcRenderer.invoke(Channels.chooseTextFile),
  startExport: (suggestedName, includeHex) => ipcRenderer.invoke(Channels.startExport, { suggestedName, includeHex }),
  exportMessages: (exportId, connectionId, queue, messages) =>
    ipcRenderer.invoke(Channels.exportMessages, { exportId, connectionId, queue, messages }),
  finishExport: (exportId, save) => ipcRenderer.invoke(Channels.finishExport, { exportId, save }),
  chooseDumpTarget: (suggestedName) => ipcRenderer.invoke(Channels.chooseDumpTarget, { suggestedName }),
  chooseDumpSource: () => ipcRenderer.invoke(Channels.chooseDumpSource),
  startDump: (connectionId, request) => ipcRenderer.invoke(Channels.startDump, { connectionId, request }),
  stepDump: (connectionId, jobId) => ipcRenderer.invoke(Channels.stepDump, { connectionId, jobId }),
  stopDump: (connectionId, jobId) => ipcRenderer.invoke(Channels.stopDump, { connectionId, jobId }),
  showFile: (fileId) => ipcRenderer.invoke(Channels.showFile, fileId),
  chooseParser: (target) => ipcRenderer.invoke(Channels.chooseParser, target),
  getQueueParser: (connectionId, queue) => ipcRenderer.invoke(Channels.getQueueParser, { connectionId, queue }),
  saveParser: (suggestedName, text) => ipcRenderer.invoke(Channels.saveParser, { suggestedName, text }),
  closeQueueManager: (connectionId) => ipcRenderer.invoke(Channels.closeQueueManager, connectionId),
  getSettings: () => ipcRenderer.invoke(Channels.getSettings),
  saveSettings: (settings) => ipcRenderer.invoke(Channels.saveSettings, settings),
  clearRecentConnections: () => ipcRenderer.invoke(Channels.clearRecentConnections),
  chooseMqClientFolder: () => ipcRenderer.invoke(Channels.chooseMqClientFolder),
  setUnsaved: (unsaved) => ipcRenderer.invoke(Channels.setUnsaved, unsaved),
  setReadAgain: (can) => ipcRenderer.invoke(Channels.setReadAgain, can),
  setProgress: (progress) => ipcRenderer.invoke(Channels.setProgress, progress),
  importV1: (choose) => ipcRenderer.invoke(Channels.importV1, choose),
  declineV1: () => ipcRenderer.invoke(Channels.declineV1),
  onConnectionLost: (listener) => subscribe(Channels.connectionLost, listener),
  onSettingsChanged: (listener) => subscribe(Channels.settingsChanged, listener),
  onMenuCommand: (listener) => subscribe(Channels.menuCommand, listener),
};

contextBridge.exposeInMainWorld('mqx', api);
