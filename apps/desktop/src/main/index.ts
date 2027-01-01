/** Starts the app and connects its parts. */
import { app, BrowserWindow, safeStorage, shell } from 'electron';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { createAppSettings } from './app-settings.ts';
import { createConnections } from './connections.ts';
import { createFiles } from './files.ts';
import { registerHandlers } from './ipc.ts';
import { askForLocalNetwork } from './local-network.ts';
import { LogFiles, logConsole } from './log.ts';
import { createAppWindow, inBackground } from './main-window.ts';
import { SecretStore } from './secrets.ts';
import { appOrigin, hardenSessions } from './security.ts';
import { SettingsStore } from './settings-store.ts';
import { Trust } from './trust.ts';
import { createUpdates } from './updates.ts';
import { readVersions } from './website.ts';

/** SET-010: the data folder is not that of v1, and stays the same whatever the app is called. */
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', join(app.getPath('appData'), 'MQ Explorer Plus 2'));
if (process.platform === 'win32') app.setAppUserModelId('be.dotconsulting.mqexplorerplus2');
if (inBackground && process.platform === 'darwin') app.setActivationPolicy('accessory'); // no Dock icon

// UI-007: a second copy would overwrite the settings and passwords of the first. The lock belongs to the data folder.
const first = app.requestSingleInstanceLock();
if (!first) app.quit();

app.whenReady().then(() => {
  if (!first) return;
  const userData = app.getPath('userData');
  const logs = new LogFiles(join(userData, 'logs'), userInfo().username);
  logConsole(logs);
  console.info(`${app.name} ${app.getVersion()} on ${process.platform}-${process.arch}`);
  hardenSessions();

  const rendererDir = join(__dirname, '../renderer');
  const store = new SettingsStore(userData);
  const secrets = new SecretStore(userData, safeStorage);
  const trust = new Trust(() => store.recentConnections);
  const appWindow = createAppWindow({
    rendererDir,
    preload: join(__dirname, '../preload/index.cjs'),
    connections: () => connections,
    // On macOS the app outlives its window; the documents went with the page, so their connections go too.
    closeAll: async () => {
      await Promise.all([connections.closeAll(), files.forget()]);
    },
  });
  const updates = createUpdates({ installed: app.getVersion(), store, readVersions, onChange: () => settings.sendState(), openExternal: (address) => shell.openExternal(address) });
  const settings = createAppSettings({ store, secrets, trust, appWindow, logFolder: logs.folder, newVersion: updates.toShow });
  const connections = createConnections({ store, secrets, trust, settings, appWindow, workerEntry: join(__dirname, 'mq-worker.js') });
  const files = createFiles({ store, connections, appWindow });

  settings.start();
  registerHandlers(appOrigin(rendererDir), { settings, connections, files, updates, appWindow });
  appWindow.open();
  updates.start();
  // Once the window is there, so it is clear which app asks. Not in the tests, which nobody watches.
  if (process.platform === 'darwin' && !inBackground) appWindow.current()?.once('show', askForLocalNetwork);
  app.on('second-instance', appWindow.show);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) appWindow.open();
  });
  app.on('before-quit', appWindow.beforeQuit);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
