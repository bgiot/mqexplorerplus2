import { app, BrowserWindow, dialog, ipcMain, nativeTheme, safeStorage, screen, shell, type IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { userInfo } from 'node:os';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { z } from 'zod';
import { describeConnection, documentTitle, filterId, formatMqError, NO_FILTER, type EmptyProgress, type MessageSummary } from '@mqx/mq-core';
import { formatDefinition, readDefinition } from '@mqx/parser';
import iconPath from '../../build/icon.png?asset';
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
  MAX_PARSER_CHARS,
  OpenedQueueSchema,
  AppProgressSchema,
  ReadAgainSchema,
  MAX_MESSAGE_BYTES,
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
import { addRecent, isRemote, recentParams, secretKey, toRecent } from '../shared/recent.ts';
import type {
  AppStatus,
  BrowseChunk,
  ConnectionFile,
  V1Import,
  ConnectRequest,
  DumpFile,
  DumpProgress,
  DumpRequest,
  ExportProgress,
  MessageBody,
  MessageProperties,
  ObjectKind,
  ObjectRows,
  ParserFile,
  QueueManagerDocument,
  QueueManagerInfo,
  AppProgress,
  ReadAgain,
  Result,
  Settings,
  SettingsState,
  PutFile,
  TextFile,
} from '../shared/types.ts';
import { csvHeader, csvRow } from './csv.ts';
import { CsvExports } from './exports.ts';
import { LogFiles, logConsole } from './log.ts';
import { enableReadAgain, installMenu } from './menu.ts';
import { workerEnvironment } from './mq-client.ts';
import { appOrigin, assertTrustedSender, hardenSessions } from './security.ts';
import { SecretStore, type Secrets } from './secrets.ts';
import { readV1Settings } from './v1-settings.ts';
import { DEFAULT_SETTINGS } from '../shared/settings.ts';
import { SettingsStore } from './settings-store.ts';
import { detectClients, installedVersion, localQueueManager, type ClientState } from './status.ts';
import { decodeTextFile, isSurelyText, splitLines } from '../shared/text-file.ts';
import { placeWindow, sameState, WindowStateFile, type WindowState } from './window-state.ts';
import { MqWorker, type RequestBody } from './workers.ts';

/** SET-010: the data folder is not that of v1, and stays the same whatever the app is called. */
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', join(app.getPath('appData'), 'MQ Explorer Plus 2'));
if (process.platform === 'win32') app.setAppUserModelId('be.dotconsulting.mqexplorerplus2');

const rendererDir = join(__dirname, '../renderer');
let clients: ClientState;
let store: SettingsStore;
let secrets: SecretStore;
let mainWindow: BrowserWindow | undefined;

interface OpenDocument {
  doc: QueueManagerDocument;
  worker: MqWorker;
  /** How it was opened, for the recent connections. Without passwords. */
  origin: Pick<ConnectRequest, 'params' | 'filter'>;
  /** What to save once this becomes a recent connection. */
  toSave: SecretsToSave;
}
/** Undefined: leave what is saved as it is. Empty: forget it. */
type SecretsToSave = Secrets | undefined;
const documents = new Map<string, OpenDocument>();
const csvExports = new CsvExports();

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
      const result = await fn(parsed.data);
      if (!result.ok) console.error(`${channel}: ${formatMqError(result.error)} ${JSON.stringify(result.error.details)}`); // NFR-031
      return result;
    } catch (e) {
      console.error(`IPC ${channel} failed`, e instanceof Error ? e.message : e);
      return fail('Unexpected error');
    }
  });
}

/**
 * CON-055. Linux without a keyring "encrypts" with a fixed key, which is no protection. Elsewhere the OS always has one;
 * asking could make macOS show a keychain question at startup, so that waits until a password is really saved.
 */
function canSavePasswords(): boolean {
  if (process.platform !== 'linux') return true;
  return safeStorage.isEncryptionAvailable() && safeStorage.getSelectedStorageBackend() !== 'basic_text';
}

/** Where v1 keeps its settings (spec 09 §2). Windows only. */
const localAppData = process.env['LOCALAPPDATA'];
const v1File = localAppData ? join(localAppData, 'MQ Explorer Plus', 'MQExplorerPlus.settings') : undefined;

function settingsState(): SettingsState {
  return {
    settings: store.settings,
    recentConnections: store.recentConnections,
    ...(store.notice ? { notice: store.notice } : {}),
    savedPasswords: store.recentConnections.filter((r) => secrets.has(secretKey(recentParams(r)) ?? '')).map((r) => r.id),
    ...(canSavePasswords() ? {} : { cannotSavePasswords: 'There is no keyring to keep passwords safe on this computer.' }),
    v1Found: !store.v1Offered && v1File !== undefined && existsSync(v1File),
  };
}

/** ARC-022 */
function updateAbout(): void {
  const client = clients.status.remoteClient;
  app.setAboutPanelOptions({
    applicationName: app.name,
    applicationVersion: app.getVersion(),
    version: '',
    copyright: '© Bertrand Giot',
    credits: client ? `IBM MQ client ${client.version ?? ''} (${client.source})\n${client.root}` : 'IBM MQ client not found',
    iconPath,
  });
}

/** Finds the MQ clients. The version of an installed one follows later: asking for it can take a second. */
function useClients(choice: Settings['mqClient']): void {
  const found = detectClients(choice);
  clients = found;
  updateAbout();
  if (!found.remote || found.status.remoteClient?.version) return;
  void installedVersion(found.remote).then((version) => {
    if (clients !== found || !found.status.remoteClient || !version) return;
    found.status.remoteClient.version = version;
    console.info(`IBM MQ client version ${version}`);
    updateAbout();
    mainWindow?.webContents.send(Channels.settingsChanged, settingsState()); // the page asks for the status again
  });
}

/** What the visible document can do (UI-024); kept for when the menu is made again. */
let readAgain: readonly ReadAgain[] = [];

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
    openGuide: () => void shell.openExternal(USER_GUIDE),
    openLogs: () => void shell.openPath(logs.folder),
  });
  enableReadAgain(readAgain);
  try {
    secrets.keepOnly(store.recentConnections.map((r) => secretKey(recentParams(r)) ?? ''));
  } catch (e) {
    console.error('Removing saved passwords failed', e instanceof Error ? e.message : e);
  }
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
  useClients(settings.mqClient); // open connections keep the client they started with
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
function rememberConnection(request: Pick<ConnectRequest, 'params' | 'filter'>, toSave: SecretsToSave, queue?: string): void {
  try {
    const entry = toRecent(request, randomUUID(), new Date(), queue);
    store.update({ recentConnections: addRecent(store.recentConnections, entry, store.settings.maxRecentConnections) });
  } catch (e) {
    console.error('Saving the recent connection failed', e instanceof Error ? e.message : e);
  }
  const key = secretKey(request.params);
  if (toSave && key !== undefined && (canSavePasswords() || Object.keys(toSave).length === 0)) {
    try {
      secrets.set(key, toSave);
    } catch (e) {
      console.error('Saving the password failed', e instanceof Error ? e.message : e);
    }
  }
  settingsChanged();
}

function withoutPassword(params: ConnectRequest['params']): ConnectRequest['params'] {
  if (params.kind === 'local') return params;
  const { password: _, ...rest } = params;
  if (!rest.tls) return rest;
  const { keyRepositoryPassword: _k, ...tls } = rest.tls;
  return { ...rest, tls };
}

/** Fills empty passwords in with the saved ones. */
function withSavedPasswords(params: ConnectRequest['params']): ConnectRequest['params'] {
  const key = secretKey(params);
  if (params.kind === 'local' || key === undefined || !secrets.has(key)) return params;
  const saved = secrets.get(key);
  return {
    ...params,
    ...(params.userId && !params.password ? { password: saved.password } : {}),
    ...(params.tls ? { tls: { ...params.tls, keyRepositoryPassword: params.tls.keyRepositoryPassword || saved.keyRepositoryPassword } } : {}),
  };
}

/** Exit libraries the user picked in the native dialog. The page cannot make the app load another one (ARC-014). */
const pickedExits = new Set<string>();
/** CCDTs the user picked or confirmed: a CCDT can name exit libraries too. */
const trustedCcdts = new Set<string>();

async function mayUseCcdt(url: string): Promise<boolean> {
  if (trustedCcdts.has(url) || store.recentConnections.some((r) => isRemote(r) && r.ccdtUrl === url)) return true;
  if (!mainWindow) return false;
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    message: 'Use this CCDT?',
    detail: `${url}\n\nA CCDT decides where the app connects, and can make it load exit libraries. Use only one you trust.`,
    buttons: ['Use It', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
  });
  if (response !== 0) return false;
  trustedCcdts.add(url);
  return true;
}

/** A name without a folder is one of the MQ installation, found on its exit path. */
function mayLoadExit(name: string): boolean {
  const library = name.replace(/\([^()]*\)$/u, '');
  if (!/[\\/]/u.test(library) || pickedExits.has(library)) return true;
  return store.recentConnections.some((r) => isRemote(r) && r.ccdtUrl === undefined && r.securityExit?.name === name);
}

const CONNECTION_FILES: Record<ConnectionFile, { title: string; filters: Electron.FileFilter[] }> = {
  keyRepository: { title: 'Key repository', filters: [{ name: 'Key repositories', extensions: ['kdb', 'p12', 'pfx'] }] },
  ccdt: { title: 'Client channel definition table', filters: [{ name: 'CCDT', extensions: ['json', 'tab'] }] },
  securityExit: { title: 'Security exit library', filters: [] },
};

async function chooseConnectionFile(kind: ConnectionFile): Promise<Result<string | null>> {
  if (!mainWindow) return fail('No window');
  const { title, filters } = CONNECTION_FILES[kind];
  const { filePaths } = await dialog.showOpenDialog(mainWindow, { title, properties: ['openFile'], filters: [...filters, { name: 'All files', extensions: ['*'] }] });
  const path = filePaths[0];
  if (path === undefined) return { ok: true, value: null };
  if (kind === 'securityExit') pickedExits.add(path);
  if (kind === 'ccdt') trustedCcdts.add(path);
  return { ok: true, value: path };
}

async function importV1(choose: boolean): Promise<Result<V1Import | null>> {
  if (!mainWindow) return fail('No window');
  let path = v1File;
  if (choose) {
    const { filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Import settings of MQ Explorer Plus 1',
      message: 'Choose MQExplorerPlus.settings',
      ...(v1File && existsSync(v1File) ? { defaultPath: v1File } : {}),
      properties: ['openFile'],
      filters: [
        { name: 'Settings', extensions: ['settings'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    path = filePaths[0];
    if (path === undefined) return { ok: true, value: null };
  }
  if (path === undefined) return fail('The settings of MQ Explorer Plus 1 were not found');
  try {
    if ((await stat(path)).size > MAX_V1_BYTES) return fail('This file is too large for a settings file');
    const v1 = readV1Settings(decodeTextFile(await readFile(path)), DEFAULT_SETTINGS, new Date());
    const settings = { ...store.settings, ...v1.settings };
    // Those of v2 stay on top.
    let recentConnections = v1.recentConnections;
    for (const r of [...store.recentConnections].reverse()) recentConnections = addRecent(recentConnections, r, Number.MAX_SAFE_INTEGER);
    store.update({ settings, recentConnections, v1Offered: true });
    settingsChanged();
    const kept = new Set(store.recentConnections.map((r) => r.id));
    const imported = v1.recentConnections.filter((r) => kept.has(r.id)).length;
    return { ok: true, value: { recentConnections: imported, skipped: v1.skipped, withUserId: v1.withUserId } };
  } catch (e) {
    return fileError('The settings of MQ Explorer Plus 1 could not be imported', e);
  }
}
const MAX_V1_BYTES = 5_000_000;

function declineV1(): Promise<Result<null>> {
  try {
    store.update({ v1Offered: true });
  } catch (e) {
    return Promise.resolve(fileError('Failed to save settings.', e));
  }
  settingsChanged();
  return Promise.resolve({ ok: true, value: null });
}

async function openQueueManager(request: ConnectRequest): Promise<Result<QueueManagerDocument>> {
  const { filter, remember } = request;
  const askedFrom = mainWindow;
  const params = request.useSaved ? withSavedPasswords(request.params) : request.params;
  if (params.kind === 'remote' && params.ccdtUrl === undefined && params.securityExit && !mayLoadExit(params.securityExit.name)) {
    return fail('Choose the security exit library with the Browse button.');
  }
  if (params.kind === 'remote' && params.ccdtUrl !== undefined && !(await mayUseCcdt(params.ccdtUrl))) {
    return fail('The CCDT was not accepted.');
  }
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
  const { connectTimeout } = store.settings;
  const result = await worker.request({ type: 'connect', params, avoidPcf: store.settings.avoidPcf }, connectTimeout * 1000, `The queue manager did not answer within ${connectTimeout} seconds`);
  if (!result.ok) {
    worker.kill();
    return result;
  }
  // On macOS the app outlives its window: without the page that asked, nobody could close this connection.
  if (!askedFrom || mainWindow !== askedFrom) {
    await worker.stop();
    return fail('The window was closed');
  }
  const tlsPassword = params.kind === 'remote' ? params.tls?.keyRepositoryPassword : undefined;
  const toSave: SecretsToSave =
    remember === undefined ? undefined : remember && params.kind === 'remote' ? { password: params.password, keyRepositoryPassword: tlsPassword } : {};
  const origin = { params: withoutPassword(params), filter };
  const info = result.value as QueueManagerInfo;
  if (request.target === 'queueManager') rememberConnection(origin, toSave);

  // CON-014: the same connection and filter activates the existing document.
  for (const open of documents.values()) {
    if (open.doc.info.uniqueId === info.uniqueId && filterId(open.doc.filter) === filterId(filter)) {
      await worker.stop();
      return { ok: true, value: open.doc };
    }
  }

  const doc: QueueManagerDocument = { connectionId, title: documentTitle(info.name, filter), info, filter };
  documents.set(connectionId, { doc, worker, origin: { ...origin, filter: NO_FILTER }, toSave });
  return { ok: true, value: doc };
}

async function listObjects(connectionId: string, kind: ObjectKind): Promise<Result<string[]>> {
  const filter = documents.get(connectionId)?.doc.filter;
  if (!filter) return fail('This queue manager is not connected');
  return askWorker(connectionId, { type: 'list', kind, filter });
}

/** Passes a request on to the worker of a connection. `T` is what the worker returns for it. */
async function askWorker<T>(connectionId: string, body: RequestBody): Promise<Result<T>> {
  const open = documents.get(connectionId);
  if (!open) return fail('This queue manager is not connected');
  return (await open.worker.request(body)) as Result<T>;
}

function rememberQueue(connectionId: string, queue: string): Promise<Result<null>> {
  const open = documents.get(connectionId);
  if (open) rememberConnection(open.origin, open.toSave, queue);
  return Promise.resolve({ ok: true, value: null });
}

/** The file ends up in memory, in the page as well. */
const MAX_TEXT_FILE_BYTES = 50 * 1024 * 1024;

async function chooseTextFile(): Promise<Result<TextFile | null>> {
  if (!mainWindow) return fail('No window');
  const { filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Text file to put',
    properties: ['openFile'],
    filters: [
      { name: 'Text files', extensions: ['txt'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  const path = filePaths[0];
  if (path === undefined) return { ok: true, value: null };
  try {
    if ((await stat(path)).size > MAX_TEXT_FILE_BYTES) return fail('This file is larger than 50 MiB');
    return { ok: true, value: { name: basename(path), lines: splitLines(decodeTextFile(await readFile(path))) } };
  } catch (e) {
    console.error('Reading a text file failed', e instanceof Error ? e.message : e);
    return fail('We encountered an error reading the file!'); // MSG-062
  }
}

/** Files chosen to put as one message. The page only knows their ids. */
const putFiles = new Map<string, string>();

async function choosePutFile(): Promise<Result<PutFile | null>> {
  if (!mainWindow) return fail('No window');
  const { filePaths } = await dialog.showOpenDialog(mainWindow, { title: 'File to put as one message', properties: ['openFile'] });
  const path = filePaths[0];
  if (path === undefined) return { ok: true, value: null };
  try {
    const { size } = await stat(path);
    if (size > MAX_MESSAGE_BYTES) return fail('This file is larger than 100 MiB, the most a message can have');
    const isText = isSurelyText(await readFile(path));
    const fileId = randomUUID();
    putFiles.set(fileId, path);
    return { ok: true, value: { fileId, name: basename(path), size, isText } };
  } catch (e) {
    return fileError('We encountered an error reading the file!', e);
  }
}

async function startExport(suggestedName: string, includeHex: boolean): Promise<Result<{ exportId: string; name: string } | null>> {
  if (!mainWindow) return fail('No window');
  const { filePath } = await dialog.showSaveDialog(mainWindow, {
    title: 'CSV export',
    defaultPath: join(app.getPath('documents'), `${suggestedName.replaceAll(/[^\w.%-]/gu, '_')}.csv`),
    filters: [
      { name: 'CSV files', extensions: ['csv'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  if (!filePath) return { ok: true, value: null };
  try {
    return { ok: true, value: await csvExports.start(filePath, includeHex, csvHeader(includeHex)) };
  } catch (e) {
    return fileError('The file could not be created', e);
  }
}

const DUMP_FILTERS = [
  { name: 'Queue dump', extensions: ['qdump'] },
  { name: 'All files', extensions: ['*'] },
];
/** Dump files the user chose. The page only knows their ids, so it cannot make the app read or write another file. */
const dumpFiles = new Map<string, { path: string; use: 'write' | 'read' }>();

function rememberDumpFile(path: string | undefined, use: 'write' | 'read'): Result<DumpFile | null> {
  if (!path) return { ok: true, value: null };
  const fileId = randomUUID();
  dumpFiles.set(fileId, { path, use });
  return { ok: true, value: { fileId, name: basename(path) } };
}

async function chooseDumpTarget(suggestedName: string): Promise<Result<DumpFile | null>> {
  if (!mainWindow) return fail('No window');
  const { filePath } = await dialog.showSaveDialog(mainWindow, {
    title: 'Create Dump',
    defaultPath: join(app.getPath('documents'), `${suggestedName.replaceAll(/[^\w.%-]/gu, '_')}.qdump`),
    filters: DUMP_FILTERS,
  });
  return rememberDumpFile(filePath, 'write');
}

async function chooseDumpSource(): Promise<Result<DumpFile | null>> {
  if (!mainWindow) return fail('No window');
  const { filePaths } = await dialog.showOpenDialog(mainWindow, { title: 'Load Dump', properties: ['openFile'], filters: DUMP_FILTERS });
  return rememberDumpFile(filePaths[0], 'read');
}

async function startDump(connectionId: string, { fileId, ...request }: DumpRequest): Promise<Result<string>> {
  const file = dumpFiles.get(fileId);
  if (!file || file.use !== (request.type === 'unload' ? 'write' : 'read')) return fail('Choose the dump file first');
  const jobId = randomUUID();
  const started = await askWorker<null>(connectionId, { type: 'startDump', jobId, request: { ...request, path: file.path } });
  return started.ok ? { ok: true, value: jobId } : started;
}

const PARSER_FILTERS = [
  { name: 'Message Parser Definition', extensions: ['mpd'] },
  { name: 'XML document', extensions: ['xml'] },
  { name: 'All files', extensions: ['*'] },
];

async function readParser(path: string): Promise<Result<ParserFile>> {
  const name = basename(path);
  try {
    if ((await stat(path)).size > MAX_PARSER_CHARS) return fail(`${name} is too large for a parser definition`);
    return { ok: true, value: { name, text: decodeTextFile(await readFile(path)) } };
  } catch (e) {
    return fileError(`The parser definition ${name} could not be read`, e);
  }
}

async function chooseParser(target: { connectionId: string; queue: string } | undefined): Promise<Result<ParserFile | null>> {
  if (!mainWindow) return fail('No window');
  const queueManager = target && documents.get(target.connectionId);
  if (target && !queueManager) return fail('This queue manager is not connected');
  const { filePaths } = await dialog.showOpenDialog(mainWindow, { title: 'Load Parser Definition', properties: ['openFile'], filters: PARSER_FILTERS });
  const path = filePaths[0];
  if (path === undefined) return { ok: true, value: null };
  const file = await readParser(path);
  if (file.ok && target && queueManager) {
    try {
      store.rememberQueueParser({ queueManagerId: queueManager.doc.info.uniqueId, queue: target.queue, path });
    } catch (e) {
      console.error('Remembering the parser definition failed', e instanceof Error ? e.message : e); // it can be used all the same
    }
  }
  return file;
}

async function getQueueParser(connectionId: string, queue: string): Promise<Result<ParserFile | null>> {
  const open = documents.get(connectionId);
  if (!open) return fail('This queue manager is not connected');
  const path = store.queueParser(open.doc.info.uniqueId, queue);
  return path === undefined ? { ok: true, value: null } : readParser(path);
}

async function saveParser(suggestedName: string, text: string): Promise<Result<string | null>> {
  if (!mainWindow) return fail('No window');
  if (!readDefinition(text).definition) return fail('This is not a valid parser definition: correct the errors first'); // PRS-032
  const { filePath } = await dialog.showSaveDialog(mainWindow, {
    title: 'Save Parser Definition',
    defaultPath: join(app.getPath('documents'), basename(suggestedName)),
    filters: PARSER_FILTERS,
  });
  if (!filePath) return { ok: true, value: null };
  try {
    await writeFile(filePath, formatDefinition(text), 'utf8');
    return { ok: true, value: basename(filePath) };
  } catch (e) {
    return fileError('The parser definition could not be saved', e);
  }
}

function fileError(message: string, e: unknown): Result<never> {
  console.error(message, e instanceof Error ? e.message : e);
  const code = e instanceof Error && 'code' in e ? ` (${String(e.code)})` : '';
  return fail(message + code);
}

async function exportMessages(exportId: string, connectionId: string, queue: string, messages: MessageSummary[]): Promise<Result<ExportProgress>> {
  const includeHex = csvExports.includesHex(exportId);
  if (includeHex === undefined) return fail('This export has ended');
  let done = 0;
  let gone = 0;
  while (done < messages.length) {
    // The worker answers with as many bodies as fit in one answer.
    const keys = messages.slice(done).map(({ msgId, correlId }) => ({ msgId, correlId }));
    const read = await askWorker<(MessageBody | null)[]>(connectionId, { type: 'readBodies', queue, keys });
    if (!read.ok) return read;
    try {
      for (const body of read.value) {
        const message = messages[done++];
        if (body && message) await csvExports.append(exportId, csvRow(message, body, includeHex));
        else gone++;
      }
    } catch (e) {
      return fileError('The file could not be written', e);
    }
  }
  return { ok: true, value: { written: done - gone, gone } };
}

/** CSV files that were saved, by the id of their export. */
const exportedFiles = new Map<string, string>();

/** UI-035. The page only knows ids, so it cannot make the app show another file. */
async function showFile(fileId: string): Promise<Result<null>> {
  const dump = dumpFiles.get(fileId);
  const path = exportedFiles.get(fileId) ?? (dump?.use === 'write' ? dump.path : undefined);
  if (path === undefined) return fail('This file is not known');
  try {
    await stat(path);
  } catch (e) {
    return fileError(`${basename(path)} cannot be shown`, e);
  }
  shell.showItemInFolder(path);
  return { ok: true, value: null };
}

async function finishExport(exportId: string, save: boolean): Promise<Result<null>> {
  try {
    const path = await csvExports.finish(exportId, save);
    if (path !== undefined) exportedFiles.set(exportId, path);
    return { ok: true, value: null };
  } catch (e) {
    return fileError('The file could not be saved', e);
  }
}

async function closeQueueManager(connectionId: string): Promise<Result<null>> {
  const open = documents.get(connectionId);
  documents.delete(connectionId);
  await open?.worker.stop();
  return { ok: true, value: null };
}

const USER_GUIDE = 'https://github.com/bgiot/mqexplorerplus2/blob/main/docs/user-guide/README.md';
const logs = new LogFiles(join(app.getPath('userData'), 'logs'), userInfo().username);

/** A parser definition has changes that are not in a file. */
let unsaved = false;
/** The user agreed to leave, or there was nothing to ask. */
let leaving = false;
let asking = false;

const wouldLose = (): boolean => documents.size > 0 || unsaved;

/** CON-062 */
async function mayLeave(): Promise<boolean> {
  if (asking || !mainWindow) return !asking;
  asking = true;
  const detail = [
    ...([...documents.values()].some((d) => d.worker.busy) ? ['An action is still running and will be stopped.'] : []),
    ...(unsaved ? ['Changes in the parser editor are not saved and will be lost.'] : []),
    ...(documents.size > 0 ? ['Open connections will be closed.'] : []),
  ].join('\n');
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'question',
    message: 'You are exiting the application. Are you sure?',
    detail,
    buttons: ['Yes', 'No'],
    defaultId: 1,
    cancelId: 1,
  });
  asking = false;
  return response === 0;
}

/** UI-036. Only Windows can show that the end is not known: elsewhere the bar would look full, so there is none. */
function showProgress(win: BrowserWindow, progress: AppProgress): void {
  const unknown = process.platform === 'win32' ? 2 : -1;
  win.setProgressBar(progress === null ? -1 : progress === 'unknown' ? unknown : progress);
}

/** Free areas of the screens, main screen first. */
function screenAreas(): Electron.Rectangle[] {
  const main = screen.getPrimaryDisplay();
  return [main, ...screen.getAllDisplays().filter((d) => d.id !== main.id)].map((d) => d.workArea);
}

/** UI-005 */
function stateOf(win: BrowserWindow): WindowState {
  const maximized = win.isMaximized();
  const normal = win.getNormalBounds();
  // A maximized window can be on another screen than its normal place: that screen counts.
  return { ...(maximized ? placeWindow(normal, [screen.getDisplayMatching(win.getBounds()).workArea]) : normal), maximized };
}

/** Saves the place of the window as it changes, so it is also known when the system ends the app. */
function followWindow(win: BrowserWindow, file: WindowStateFile): void {
  let last: WindowState | undefined;
  let timer: NodeJS.Timeout | undefined;
  const save = () => {
    clearTimeout(timer);
    // Unchanged since it opened: what is saved stays. It can be a place on a screen that is only away for now.
    if (!last || win.isDestroyed()) return;
    const state = stateOf(win);
    if (sameState(state, last)) return;
    last = state;
    file.write(state);
  };
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(save, 500);
  };
  win.once('show', () => {
    last = stateOf(win);
    win.on('move', later);
    win.on('resize', later);
  });
  win.on('close', save);
  win.on('closed', () => clearTimeout(timer));
}

function createMainWindow(): BrowserWindow {
  const stateFile = new WindowStateFile(app.getPath('userData'));
  const saved = stateFile.read();
  const bounds = saved && placeWindow(saved, screenAreas());
  const win = new BrowserWindow({
    ...(bounds ?? { width: 1200, height: 800 }),
    show: false,
    title: app.name,
    ...(process.platform === 'darwin' ? {} : { icon: iconPath }), // macOS takes it from the app bundle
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
  if (inBackground) {
    win.setOpacity(0);
    win.setIgnoreMouseEvents(true);
  }
  // Once more: on Windows, a screen with another scale than the main one changes the size given at creation.
  if (bounds) win.setBounds(bounds);
  followWindow(win, stateFile);
  win.once('ready-to-show', () => {
    if (saved?.maximized) win.maximize();
    if (inBackground) win.showInactive();
    else win.show();
  });
  win.on('close', (event) => {
    if (leaving || !wouldLose()) return;
    event.preventDefault();
    void mayLeave().then((yes) => {
      if (!yes || win.isDestroyed()) return;
      showProgress(win, null); // on macOS the icon stays
      win.destroy(); // 'closed' disconnects
    });
  });
  win.webContents.on('render-process-gone', () => showProgress(win, null));
  win.on('closed', () => {
    unsaved = false;
    // On macOS the app outlives its window; the documents went with the page, so their connections go too.
    mainWindow = undefined;
    for (const { worker } of documents.values()) void worker.stop();
    documents.clear();
    putFiles.clear();
    dumpFiles.clear();
    exportedFiles.clear();
    void csvExports.abandonAll();
  });
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devUrl) void win.loadURL(devUrl);
  else void win.loadFile(join(rendererDir, 'index.html'));
  return win;
}

/**
 * For the end-to-end tests: the window is there, and can be captured, but nobody sees it and it never takes the
 * focus, so the person running the tests can go on working.
 */
const inBackground = process.env['MQX_BACKGROUND'] === '1';
if (inBackground && process.platform === 'darwin') app.setActivationPolicy('accessory'); // no Dock icon

app.whenReady().then(() => {
  logConsole(logs);
  console.info(`${app.name} ${app.getVersion()} on ${process.platform}-${process.arch}`);
  hardenSessions();
  store = new SettingsStore(app.getPath('userData'));
  secrets = new SecretStore(app.getPath('userData'), safeStorage);
  useClients(store.settings.mqClient);
  settingsChanged(); // before the window, so it opens in the right theme
  console.info(
    `IBM MQ client: ${clients.status.remoteClient ? `${clients.status.remoteClient.source} at ${clients.status.remoteClient.root}` : 'not found'}; ` +
      `local installation: ${clients.status.localInstallation?.root ?? 'none'}`,
  );

  const proposed = clients.local ? localQueueManager(clients.local) : Promise.resolve(undefined);
  ipcMain.handle(Channels.getStatus, async (event): Promise<AppStatus> => {
    assertTrustedSender(event, appOrigin(rendererDir));
    const queueManager = await proposed;
    const { status } = clients;
    return status.localInstallation && queueManager ? { ...status, localInstallation: { ...status.localInstallation, queueManager } } : status;
  });
  handle(Channels.openQueueManager, ConnectRequestSchema, openQueueManager);
  handle(Channels.chooseConnectionFile, ConnectionFileSchema, chooseConnectionFile);
  handle(Channels.setReadAgain, ReadAgainSchema, (can) => {
    readAgain = can;
    enableReadAgain(can);
    return Promise.resolve({ ok: true, value: null });
  });
  handle(Channels.setProgress, AppProgressSchema, (progress) => {
    if (mainWindow) showProgress(mainWindow, progress);
    return Promise.resolve({ ok: true, value: null });
  });
  handle(Channels.setUnsaved, z.boolean(), (value) => {
    unsaved = value;
    return Promise.resolve({ ok: true, value: null });
  });
  handle(Channels.importV1, z.boolean(), importV1);
  handle(Channels.declineV1, z.undefined(), declineV1);
  handle(Channels.listObjects, ListObjectsRequestSchema, (r) => listObjects(r.connectionId, r.kind));
  handle(Channels.describeObjects, DescribeObjectsRequestSchema, (r) =>
    askWorker<ObjectRows[ObjectKind][]>(r.connectionId, { type: 'describe', kind: r.kind, names: r.names }),
  );
  handle(Channels.startBrowse, StartBrowseSchema, (r) => askWorker<number>(r.connectionId, { type: 'startBrowse', request: r.request }));
  handle(Channels.browseNext, BrowseNextSchema, (r) =>
    askWorker<BrowseChunk>(r.connectionId, { type: 'browseNext', browseId: r.browseId, max: r.max }),
  );
  handle(Channels.stopBrowse, StopBrowseSchema, (r) => askWorker<null>(r.connectionId, { type: 'stopBrowse', browseId: r.browseId }));
  handle(Channels.readMessage, ReadMessageSchema, (r) =>
    askWorker<MessageBody | null>(r.connectionId, { type: 'readMessage', queue: r.queue, key: r.key, maxBytes: r.maxBytes }),
  );
  handle(Channels.readProperties, ReadPropertiesSchema, (r) =>
    askWorker<MessageProperties | null>(r.connectionId, { type: 'readProperties', queue: r.queue, key: r.key }),
  );
  handle(Channels.findQueues, ConnectionIdSchema, (id) => askWorker<string[]>(id, { type: 'list', kind: 'queues', filter: NO_FILTER }));
  handle(Channels.rememberQueue, OpenedQueueSchema, (r) => rememberQueue(r.connectionId, r.queue));
  handle(Channels.matchBodies, MatchBodiesSchema, ({ connectionId, ...r }) => askWorker<(boolean | null)[]>(connectionId, { type: 'matchBodies', ...r }));
  handle(Channels.putMessages, PutMessagesSchema, (r) => askWorker<number>(r.connectionId, { type: 'putMessages', request: r.request }));
  handle(Channels.deleteMessages, DeleteMessagesSchema, ({ connectionId, ...r }) => askWorker<number>(connectionId, { type: 'deleteMessages', ...r }));
  handle(Channels.putFile, PutFileSchema, ({ connectionId, fileId, request }) => {
    const path = putFiles.get(fileId);
    return path === undefined ? Promise.resolve(fail('Choose the file first')) : askWorker<number>(connectionId, { type: 'putFile', path, request });
  });
  handle(Channels.forwardMessages, ForwardMessagesSchema, ({ connectionId, ...r }) => askWorker<number>(connectionId, { type: 'forwardMessages', ...r }));
  handle(Channels.changeQueue, ChangeQueueSchema, ({ connectionId, ...r }) => askWorker<null>(connectionId, { type: 'changeQueue', ...r }));
  handle(Channels.emptyQueue, EmptyQueueSchema, ({ connectionId, ...r }) => askWorker<EmptyProgress>(connectionId, { type: 'emptyQueue', ...r }));
  handle(Channels.changeChannel, ChangeChannelSchema, ({ connectionId, ...r }) => askWorker<null>(connectionId, { type: 'changeChannel', ...r }));
  handle(Channels.changeListener, ChangeListenerSchema, ({ connectionId, ...r }) => askWorker<null>(connectionId, { type: 'changeListener', ...r }));
  handle(Channels.choosePutFile, z.undefined(), choosePutFile);
  handle(Channels.chooseTextFile, z.undefined(), chooseTextFile);
  handle(Channels.startExport, StartExportSchema, (r) => startExport(r.suggestedName, r.includeHex));
  handle(Channels.exportMessages, ExportMessagesSchema, (r) => exportMessages(r.exportId, r.connectionId, r.queue, r.messages));
  handle(Channels.finishExport, FinishExportSchema, (r) => finishExport(r.exportId, r.save));
  handle(Channels.chooseDumpTarget, ChooseDumpTargetSchema, (r) => chooseDumpTarget(r.suggestedName));
  handle(Channels.chooseDumpSource, z.undefined(), chooseDumpSource);
  handle(Channels.startDump, StartDumpSchema, (r) => startDump(r.connectionId, r.request));
  handle(Channels.stepDump, DumpJobSchema, (r) => askWorker<DumpProgress>(r.connectionId, { type: 'stepDump', jobId: r.jobId }));
  handle(Channels.stopDump, DumpJobSchema, (r) => askWorker<DumpProgress>(r.connectionId, { type: 'stopDump', jobId: r.jobId }));
  handle(Channels.showFile, ShowFileSchema, showFile);
  handle(Channels.chooseParser, ChooseParserSchema, chooseParser);
  handle(Channels.getQueueParser, QueueParserRequestSchema, (r) => getQueueParser(r.connectionId, r.queue));
  handle(Channels.saveParser, SaveParserSchema, (r) => saveParser(r.suggestedName, r.text));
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

app.on('before-quit', (event) => {
  if (leaving) return;
  if (!wouldLose()) {
    leaving = true;
    return;
  }
  event.preventDefault();
  void mayLeave().then(async (yes) => {
    if (!yes) return;
    leaving = true;
    // CON-062: disconnect everything before leaving.
    await Promise.all([...documents.values()].map((d) => d.worker.stop()));
    app.quit();
  });
});
