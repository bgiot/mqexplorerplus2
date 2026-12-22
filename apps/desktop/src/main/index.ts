import { app, BrowserWindow, dialog, ipcMain, nativeTheme, type IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import { describeConnection, documentTitle, filterId } from '@mqx/mq-core';
import { Channels } from '../shared/channels.ts';
import {
  ConnectionIdSchema,
  ConnectRequestSchema,
  DescribeObjectsRequestSchema,
  ListObjectsRequestSchema,
  SettingsSchema,
} from '../shared/schemas.ts';
import { addRecent, toRecent } from '../shared/recent.ts';
import type {
  ConnectRequest,
  ObjectKind,
  ObjectRows,
  QueueManagerDocument,
  QueueManagerInfo,
  Result,
  Settings,
  SettingsState,
} from '../shared/types.ts';
import { installMenu } from './menu.ts';
import { workerEnvironment } from './mq-client.ts';
import { appOrigin, assertTrustedSender, hardenSessions } from './security.ts';
import { SettingsStore } from './settings-store.ts';
import { detectClients, type ClientState } from './status.ts';
import { MqWorker } from './workers.ts';

const rendererDir = join(__dirname, '../renderer');
let clients: ClientState;
let store: SettingsStore;
let mainWindow: BrowserWindow | undefined;

interface OpenDocument {
  doc: QueueManagerDocument;
  worker: MqWorker;
}
const documents = new Map<string, OpenDocument>();

const fail = (message: string): Result<never> => ({ ok: false, error: { message, details: {} } });

/** Registers an IPC handler that checks the sender and validates input before running (ARC-014, ARC-030). */
function handle<S extends z.ZodType, T>(
  channel: string,
  schema: S,
  fn: (input: z.infer<S>) => Promise<Result<T>>,
): void {
  const origin = appOrigin(rendererDir);
  ipcMain.handle(channel, async (event: IpcMainInvokeEvent, raw: unknown): Promise<Result<T>> => {
    assertTrustedSender(event, origin);
    const parsed = schema.safeParse(raw);
    if (!parsed.success) return fail('Invalid request');
    try {
      return await fn(parsed.data);
    } catch (e) {
      console.error(`IPC ${channel} failed`, e instanceof Error ? e.message : e);
      return fail('Unexpected error');
    }
  });
}

function settingsState(): SettingsState {
  return {
    settings: store.settings,
    recentConnections: store.recentConnections,
    ...(store.notice ? { notice: store.notice } : {}),
  };
}

/** Brings the window, the menu and the page in line with the stored settings (SET-001). */
function settingsChanged(): void {
  // Drives prefers-color-scheme in the page and the native frame; 'system' follows OS changes live.
  nativeTheme.themeSource = store.settings.theme;
  installMenu({
    recentConnections: store.recentConnections,
    canLocal: clients.local !== undefined,
    canRemote: clients.remote !== undefined,
    send: (command) => mainWindow?.webContents.send(Channels.menuCommand, command),
    clearRecent: () => void clearRecentConnections(),
  });
  mainWindow?.webContents.send(Channels.settingsChanged, settingsState());
}

/** Folders the user picked in the native dialog. The page cannot make the app load a library from elsewhere. */
const pickedClientFolders = new Set<string>();

function saveSettings(settings: Settings): Promise<Result<null>> {
  const { mqClient } = settings;
  const current = store.settings.mqClient;
  if (mqClient.mode === 'custom' && !pickedClientFolders.has(mqClient.path) && !(current.mode === 'custom' && current.path === mqClient.path)) {
    return Promise.resolve(fail('Choose the MQ client folder with the Browse button.'));
  }
  try {
    store.update({ settings });
  } catch (e) {
    console.error('Saving settings failed', e instanceof Error ? e.message : e);
    return Promise.resolve(fail('Failed to save settings.'));
  }
  clients = detectClients(settings.mqClient); // open connections keep the client they started with
  settingsChanged();
  return Promise.resolve({ ok: true, value: null });
}

function clearRecentConnections(): Promise<Result<null>> {
  try {
    store.update({ recentConnections: [] });
  } catch (e) {
    console.error('Clearing recent connections failed', e instanceof Error ? e.message : e);
    return Promise.resolve(fail('Failed to save settings.'));
  }
  settingsChanged();
  return Promise.resolve({ ok: true, value: null });
}

async function chooseMqClientFolder(): Promise<Result<string | null>> {
  if (!mainWindow) return fail('No window');
  const { filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'IBM MQ client folder',
    message: 'Choose the MQ installation folder: the one that holds lib64 (macOS, Linux) or bin64 (Windows)',
    properties: ['openDirectory'],
  });
  const folder = filePaths[0];
  if (folder === undefined) return { ok: true, value: null };
  pickedClientFolders.add(folder);
  return { ok: true, value: folder };
}

/** CON-030. A problem with the settings file must not fail the connection that was just opened. */
function rememberConnection(request: ConnectRequest): void {
  try {
    const entry = toRecent(request, randomUUID(), new Date());
    store.update({ recentConnections: addRecent(store.recentConnections, entry, store.settings.maxRecentConnections) });
    settingsChanged();
  } catch (e) {
    console.error('Saving the recent connection failed', e instanceof Error ? e.message : e);
  }
}

async function openQueueManager(request: ConnectRequest): Promise<Result<QueueManagerDocument>> {
  const { params, filter } = request;
  const location = params.kind === 'local' ? clients.local : clients.remote;
  if (!location) {
    return fail(params.kind === 'local' ? 'No local IBM MQ installation was found' : 'IBM MQ client not found');
  }

  const connectionId = randomUUID();
  const env = workerEnvironment(location, process.platform, process.env);
  const worker = new MqWorker(join(__dirname, 'mq-worker.js'), env, params.queueManager || 'default', () => {
    documents.delete(connectionId);
    mainWindow?.webContents.send(Channels.connectionLost, connectionId);
  });

  console.info(`Connecting ${describeConnection(params)} with the ${location.source} MQ client`); // no secrets (NFR-021)
  const result = await worker.request({ type: 'connect', params });
  if (!result.ok) {
    await worker.stop();
    return result;
  }
  const info = result.value as QueueManagerInfo;
  rememberConnection(request);

  // CON-014: the same connection and filter activates the existing document.
  for (const open of documents.values()) {
    if (open.doc.info.uniqueId === info.uniqueId && filterId(open.doc.filter) === filterId(filter)) {
      await worker.stop();
      return { ok: true, value: open.doc };
    }
  }

  const doc: QueueManagerDocument = { connectionId, title: documentTitle(info.name, filter), info, filter };
  documents.set(connectionId, { doc, worker });
  return { ok: true, value: doc };
}

async function listObjects(connectionId: string, kind: ObjectKind): Promise<Result<string[]>> {
  const open = documents.get(connectionId);
  if (!open) return fail('This queue manager is not connected');
  const result = await open.worker.request({ type: 'list', kind, filter: open.doc.filter });
  return result.ok ? { ok: true, value: result.value as string[] } : result;
}

async function describeObjects(connectionId: string, kind: ObjectKind, names: string[]): Promise<Result<ObjectRows[ObjectKind][]>> {
  const open = documents.get(connectionId);
  if (!open) return fail('This queue manager is not connected');
  const result = await open.worker.request({ type: 'describe', kind, names });
  return result.ok ? { ok: true, value: result.value as ObjectRows[ObjectKind][] } : result;
}

async function closeQueueManager(connectionId: string): Promise<Result<null>> {
  const open = documents.get(connectionId);
  documents.delete(connectionId);
  await open?.worker.stop();
  return { ok: true, value: null };
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    show: false,
    title: 'MQ Explorer Plus',
    // Match the page background so no white flash shows in dark mode before the page paints.
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#15181e' : '#f6f7f9',
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true, // ARC-014
      sandbox: true, // ARC-014
      nodeIntegration: false, // ARC-014
      webSecurity: true,
      webviewTag: false,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => {
    // On macOS the app outlives its window; the documents went with the page, so their connections go too.
    mainWindow = undefined;
    for (const { worker } of documents.values()) void worker.stop();
    documents.clear();
  });
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devUrl) void win.loadURL(devUrl);
  else void win.loadFile(join(rendererDir, 'index.html'));
  return win;
}

app.whenReady().then(() => {
  hardenSessions();
  store = new SettingsStore(app.getPath('userData'));
  clients = detectClients(store.settings.mqClient);
  settingsChanged(); // before the window, so it opens in the right theme
  console.info(
    `IBM MQ client: ${clients.status.remoteClient ? `${clients.status.remoteClient.source} at ${clients.status.remoteClient.root}` : 'not found'}; ` +
      `local installation: ${clients.status.localInstallation?.root ?? 'none'}`,
  );

  ipcMain.handle(Channels.getStatus, (event) => {
    assertTrustedSender(event, appOrigin(rendererDir));
    return clients.status;
  });
  handle(Channels.openQueueManager, ConnectRequestSchema, openQueueManager);
  handle(Channels.listObjects, ListObjectsRequestSchema, (r) => listObjects(r.connectionId, r.kind));
  handle(Channels.describeObjects, DescribeObjectsRequestSchema, (r) => describeObjects(r.connectionId, r.kind, r.names));
  handle(Channels.closeQueueManager, ConnectionIdSchema, closeQueueManager);
  ipcMain.handle(Channels.getSettings, (event) => {
    assertTrustedSender(event, appOrigin(rendererDir));
    return settingsState();
  });
  handle(Channels.saveSettings, SettingsSchema, saveSettings);
  handle(Channels.clearRecentConnections, z.undefined(), clearRecentConnections);
  handle(Channels.chooseMqClientFolder, z.undefined(), chooseMqClientFolder);

  mainWindow = createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

let quitting = false;
app.on('before-quit', (event) => {
  if (quitting || documents.size === 0) return;
  // CON-062: disconnect everything before leaving.
  event.preventDefault();
  quitting = true;
  void Promise.all([...documents.values()].map((d) => d.worker.stop())).finally(() => app.quit());
});

