/**
 * Sandboxed preload (ARC-014): exposes the narrow `window.mqx` API and nothing else.
 * No business logic here; main validates every call.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { MqxApi } from '../shared/api.ts';
import { Channels } from '../shared/channels.ts';

const api: MqxApi = {
  getStatus: () => ipcRenderer.invoke(Channels.getStatus),
  openQueueManager: (request) => ipcRenderer.invoke(Channels.openQueueManager, request),
  listObjects: (connectionId, kind) => ipcRenderer.invoke(Channels.listObjects, { connectionId, kind }),
  describeObjects: (connectionId, kind, names) => ipcRenderer.invoke(Channels.describeObjects, { connectionId, kind, names }),
  closeQueueManager: (connectionId) => ipcRenderer.invoke(Channels.closeQueueManager, connectionId),
  getTheme: () => ipcRenderer.invoke(Channels.getTheme),
  setTheme: (theme) => ipcRenderer.invoke(Channels.setTheme, theme),
  onConnectionLost: (listener) => {
    // Only the payload reaches the page, never the IpcRendererEvent.
    const wrapped = (_event: IpcRendererEvent, connectionId: unknown): void => {
      if (typeof connectionId === 'string') listener(connectionId);
    };
    ipcRenderer.on(Channels.connectionLost, wrapped);
    return () => ipcRenderer.removeListener(Channels.connectionLost, wrapped);
  },
};

contextBridge.exposeInMainWorld('mqx', api);
