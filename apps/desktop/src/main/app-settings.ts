/** Settings, recent connections and saved passwords, and what follows from them: the theme, the menu and the MQ client. */
import { app, dialog, nativeTheme, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import iconPath from '../../build/icon.png?asset';
import { Channels } from '../shared/channels.ts';
import { addRecent, recentParams, secretKey, toRecent } from '../shared/recent.ts';
import { DEFAULT_SETTINGS } from '../shared/settings.ts';
import { decodeTextFile } from '@mqx/engine';
import type { AppStatus, ConnectRequest, ReadAgain, Result, Settings, SettingsState, V1Import } from '../shared/types.ts';
import type { AppWindow } from './main-window.ts';
import { enableReadAgain, installMenu } from './menu.ts';
import type { SecretsToSave } from './passwords.ts';
import { done, fail, fileError } from './result.ts';
import type { SecretStore } from './secrets.ts';
import type { SettingsStore } from './settings-store.ts';
import { detectClients, installedVersion, localQueueManager, type ClientState } from './status.ts';
import type { Trust } from './trust.ts';
import { readV1Settings } from './v1-settings.ts';

const USER_GUIDE = 'https://github.com/bgiot/mqexplorerplus2/blob/main/docs/user-guide/README.md';
const MAX_V1_BYTES = 5_000_000;

/** Where v1 keeps its settings (spec 09 §2). Windows only. */
const localAppData = process.env['LOCALAPPDATA'];
const v1File = localAppData ? join(localAppData, 'MQ Explorer Plus', 'MQExplorerPlus.settings') : undefined;

export type AppSettings = ReturnType<typeof createAppSettings>;

export function createAppSettings({ store, secrets, trust, appWindow, logFolder, newVersion }: { store: SettingsStore; secrets: SecretStore; trust: Trust; appWindow: AppWindow; logFolder: string; newVersion: () => string | undefined }) {
  let clients: ClientState; // set by `start`
  /** CON-055. On Linux not before a keyring was found, a moment after the start. */
  let canSavePasswords = process.platform !== 'linux';
  /** The queue manager of this computer to propose. Asked once, at the start. */
  let proposed: Promise<string | undefined> = Promise.resolve(undefined);

  function settingsState(): SettingsState {
    const version = newVersion();
    return {
      settings: store.settings,
      recentConnections: store.recentConnections,
      ...(store.notice ? { notice: store.notice } : {}),
      savedPasswords: store.recentConnections.filter((r) => secrets.has(secretKey(recentParams(r)) ?? '')).map((r) => r.id),
      ...(canSavePasswords ? {} : { cannotSavePasswords: 'There is no keyring to keep passwords safe on this computer.' }),
      v1Found: !store.v1Offered && v1File !== undefined && existsSync(v1File),
      ...(version === undefined ? {} : { newVersion: version }),
    };
  }

  /** Gives the page the present state. */
  const sendState = (): void => appWindow.send(Channels.settingsChanged, settingsState());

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
      sendState(); // the page asks for the status again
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
      send: (command) => appWindow.send(Channels.menuCommand, command),
      clearRecent: () => void clearRecentConnections(),
      openGuide: () => void shell.openExternal(USER_GUIDE),
      openLogs: () => void shell.openPath(logFolder),
    });
    enableReadAgain(readAgain);
    try {
      // Not while the settings file could not be read: with that file back in place, its passwords are still there.
      if (!store.notice) secrets.keepOnly(store.recentConnections.map((r) => secretKey(recentParams(r)) ?? ''));
    } catch (e) {
      console.error('Removing saved passwords failed', e instanceof Error ? e.message : e);
    }
    sendState();
  }

  function saveSettings(settings: Settings): Promise<Result<null>> {
    const { mqClient } = settings;
    if (!trust.mayUseClient(mqClient, store.settings.mqClient)) {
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
    return Promise.resolve(done);
  }

  function clearRecentConnections(): Promise<Result<null>> {
    try {
      store.update({ recentConnections: [] });
      secrets.keepOnly([]); // the user asked for it, so always
    } catch (e) {
      console.error('Clearing recent connections failed', e instanceof Error ? e.message : e);
      return Promise.resolve(fail('Failed to save settings.'));
    }
    settingsChanged();
    return Promise.resolve(done);
  }

  async function chooseMqClientFolder(): Promise<Result<string | null>> {
    const mainWindow = appWindow.current();
    if (!mainWindow) return fail('No window');
    const { filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'IBM MQ client folder',
      message: 'Choose the MQ installation folder: the one that holds lib64 (macOS, Linux) or bin64 (Windows)',
      properties: ['openDirectory'],
    });
    const folder = filePaths[0];
    if (folder === undefined) return { ok: true, value: null };
    trust.addClientFolder(folder);
    return { ok: true, value: folder };
  }

  /** Whether passwords are saved for this connection, and can be saved again. */
  function remembersPasswords(params: ConnectRequest['params']): boolean {
    const key = secretKey(params);
    return key !== undefined && secrets.has(key) && canSavePasswords;
  }

  /**
   * CON-034. Never fails: a problem with the file must not fail the connection that was just opened. That connection does
   * not wait for it either: the first time, macOS can ask the user whether the app may use the keychain.
   */
  async function savePasswords(params: ConnectRequest['params'], toSave: SecretsToSave): Promise<void> {
    const key = secretKey(params);
    if (!toSave || key === undefined) return;
    try {
      if (Object.keys(toSave).length > 0 && !(await secrets.canProtect())) return;
      await secrets.set(key, toSave);
    } catch (e) {
      console.error('Saving the password failed', e instanceof Error ? e.message : e);
    }
    settingsChanged(); // tells the page, and forgets it again when its connection was removed meanwhile
  }

  /** CON-030. A problem with the settings file must not fail the connection that was just opened. Done when the passwords are saved too. */
  function rememberConnection(request: Pick<ConnectRequest, 'params' | 'filter'>, toSave: SecretsToSave, queue?: string): Promise<void> {
    try {
      const entry = toRecent(request, randomUUID(), new Date(), queue);
      store.update({ recentConnections: addRecent(store.recentConnections, entry, store.settings.maxRecentConnections) });
    } catch (e) {
      console.error('Saving the recent connection failed', e instanceof Error ? e.message : e);
    }
    settingsChanged();
    return savePasswords(request.params, toSave);
  }

  async function importV1(choose: boolean): Promise<Result<V1Import | null>> {
    const mainWindow = appWindow.current();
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

  function declineV1(): Promise<Result<null>> {
    try {
      store.update({ v1Offered: true });
    } catch (e) {
      return Promise.resolve(fileError('Failed to save settings.', e));
    }
    settingsChanged();
    return Promise.resolve(done);
  }

  /** Applies the stored settings. Before the window is made, so it opens in the right theme. */
  function start(): void {
    useClients(store.settings.mqClient);
    settingsChanged();
    const { remoteClient, localInstallation } = clients.status;
    console.info(`IBM MQ client: ${remoteClient ? `${remoteClient.source} at ${remoteClient.root}` : 'not found'}; local installation: ${localInstallation?.root ?? 'none'}`);
    if (clients.local) proposed = localQueueManager(clients.local);
    void secrets.canProtect().then((can) => {
      if (can === canSavePasswords) return;
      canSavePasswords = can;
      sendState();
    });
  }

  async function status(): Promise<AppStatus> {
    const queueManager = await proposed;
    const { status } = clients;
    return status.localInstallation && queueManager ? { ...status, localInstallation: { ...status.localInstallation, queueManager } } : status;
  }

  function setReadAgain(can: readonly ReadAgain[]): void {
    readAgain = can;
    enableReadAgain(can);
  }

  return {
    start,
    status,
    state: settingsState,
    sendState,
    setReadAgain,
    save: saveSettings,
    clearRecentConnections,
    chooseMqClientFolder,
    importV1,
    declineV1,
    rememberConnection,
    remembersPasswords,
    savePasswords,
    clientFor: (kind: ConnectRequest['params']['kind']) => (kind === 'local' ? clients.local : clients.remote),
  };
}
