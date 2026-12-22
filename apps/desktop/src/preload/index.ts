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
  listObjects: (connectionId, kind) => ipcRenderer.invoke(Channels.listObjects, { connectionId, kind }),
  describeObjects: (connectionId, kind, names) => ipcRenderer.invoke(Channels.describeObjects, { connectionId, kind, names }),
  closeQueueManager: (connectionId) => ipcRenderer.invoke(Channels.closeQueueManager, connectionId),
  getSettings: () => ipcRenderer.invoke(Channels.getSettings),
  saveSettings: (settings) => ipcRenderer.invoke(Channels.saveSettings, settings),
  clearRecentConnections: () => ipcRenderer.invoke(Channels.clearRecentConnections),
  chooseMqClientFolder: () => ipcRenderer.invoke(Channels.chooseMqClientFolder),
  onConnectionLost: (listener) => subscribe(Channels.connectionLost, listener),
  onSettingsChanged: (listener) => subscribe(Channels.settingsChanged, listener),
  onMenuCommand: (listener) => subscribe(Channels.menuCommand, listener),
};

contextBridge.exposeInMainWorld('mqx', api);
