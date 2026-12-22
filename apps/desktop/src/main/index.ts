import { app, BrowserWindow, ipcMain, nativeTheme, type IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { z } from 'zod';
import { describeConnection, documentTitle, filterId } from '@mqx/mq-core';
import { Channels } from '../shared/channels.ts';
import {
  ConnectionIdSchema,
  ConnectRequestSchema,
  DescribeObjectsRequestSchema,
  ListObjectsRequestSchema,
  ThemeSchema,
} from '../shared/schemas.ts';
import { applyTheme, loadTheme, saveTheme } from './preferences.ts';
import type { ConnectRequest, ObjectKind, ObjectRows, QueueManagerDocument, QueueManagerInfo, Result } from '../shared/types.ts';
import { workerEnvironment } from './mq-client.ts';
import { appOrigin, assertTrustedSender, hardenSessions } from './security.ts';
import { detectClients, type ClientState } from './status.ts';
import { MqWorker } from './workers.ts';

const rendererDir = join(__dirname, '../renderer');
let clients: ClientState;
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
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devUrl) void win.loadURL(devUrl);
  else void win.loadFile(join(rendererDir, 'index.html'));
  return win;
}

app.whenReady().then(() => {
  hardenSessions();
  applyTheme(loadTheme());
  clients = detectClients();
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
  ipcMain.handle(Channels.getTheme, (event) => {
    assertTrustedSender(event, appOrigin(rendererDir));
    return loadTheme();
  });
  handle(Channels.setTheme, ThemeSchema, (theme) => {
    applyTheme(theme);
    saveTheme(theme);
    return Promise.resolve({ ok: true, value: theme });
  });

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

