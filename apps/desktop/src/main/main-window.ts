/** The window of the app: its place, its page, and the question before it closes. */
import { app, BrowserWindow, dialog, nativeTheme, screen } from 'electron';
import { join } from 'node:path';
import iconPath from '../../build/icon.png?asset';
import type { AppProgress } from '../shared/types.ts';
import { placeWindow, sameState, WindowStateFile, type WindowState } from './window-state.ts';

/**
 * For the end-to-end tests: the window is there, and can be captured, but nobody sees it and it never takes the
 * focus, so the person running the tests can go on working.
 */
export const inBackground = process.env['MQX_BACKGROUND'] === '1';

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

/**
 * Saves the place of the window as it changes, so it is also known when the system ends the app. Call it once the
 * window is shown. Its `show` event is no sign for that: on macOS it can come late, or never while nobody sees the window.
 */
function followWindow(win: BrowserWindow, file: WindowStateFile): void {
  let last = stateOf(win);
  let timer: NodeJS.Timeout | undefined;
  const save = () => {
    clearTimeout(timer);
    // Unchanged since it opened: what is saved stays. It can be a place on a screen that is only away for now.
    if (win.isDestroyed()) return;
    const state = stateOf(win);
    if (sameState(state, last)) return;
    last = state;
    file.write(state);
  };
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(save, 500);
  };
  win.on('move', later);
  win.on('resize', later);
  win.on('close', save);
  win.on('closed', () => clearTimeout(timer));
}

/** What the window has to know about the connections. */
interface OpenConnections {
  any(): boolean;
  busy(): boolean;
}

export type AppWindow = ReturnType<typeof createAppWindow>;

export function createAppWindow(needs: {
  rendererDir: string;
  preload: string;
  /** Asked for when needed: connections need the window as well. */
  connections: () => OpenConnections;
  /** Ends all that the page has open. Done when it is safe to end the app: nothing is half written or connected (CON-062). */
  closeAll: () => Promise<void>;
}) {
  const { rendererDir, preload, connections, closeAll } = needs;
  let mainWindow: BrowserWindow | undefined;

  /** A parser definition has changes that are not in a file. */
  let unsaved = false;
  /** The user agreed to leave, or there was nothing to ask. */
  let leaving = false;
  let asking = false;
  /** Runs while the app waits for all to be closed, after the user agreed. */
  let closing: Promise<void> | undefined;

  const wouldLose = (): boolean => connections().any() || unsaved;

  /** CON-062 */
  async function mayLeave(): Promise<boolean> {
    if (asking || !mainWindow) return !asking;
    asking = true;
    const detail = [
      ...(connections().busy() ? ['An action is still running and will be stopped.'] : []),
      ...(unsaved ? ['Changes in the parser editor are not saved and will be lost.'] : []),
      ...(connections().any() ? ['Open connections will be closed.'] : []),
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

  function finishAll(): Promise<void> {
    closing ??= closeAll().finally(() => (closing = undefined));
    return closing;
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
        preload,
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
    win.once('ready-to-show', () => {
      if (saved?.maximized) win.maximize();
      if (inBackground) win.showInactive();
      else win.show();
      followWindow(win, stateFile);
    });
    win.on('close', (event) => {
      if (leaving || (!closing && !wouldLose())) return;
      event.preventDefault();
      if (closing) return; // it goes by itself
      void mayLeave().then(async (yes) => {
        if (!yes || win.isDestroyed()) return;
        // Without a window the app ends on Windows and Linux, and the MQ workers with it: first let them finish.
        await finishAll();
        if (win.isDestroyed()) return;
        showProgress(win, null); // on macOS the icon stays
        win.destroy();
      });
    });
    win.webContents.on('render-process-gone', () => showProgress(win, null));
    win.on('closed', () => {
      unsaved = false;
      mainWindow = undefined;
      void closeAll(); // the page can also be gone without a question
    });
    const devUrl = process.env['ELECTRON_RENDERER_URL'];
    if (!app.isPackaged && devUrl) void win.loadURL(devUrl);
    else void win.loadFile(join(rendererDir, 'index.html'));
    return win;
  }

  function open(): void {
    mainWindow = createMainWindow();
  }

  function beforeQuit(event: Electron.Event): void {
    if (leaving) return;
    if (closing) {
      event.preventDefault();
      void closing.then(() => app.quit());
      return;
    }
    if (!wouldLose()) {
      leaving = true;
      return;
    }
    event.preventDefault();
    void mayLeave().then(async (yes) => {
      if (!yes) return;
      await finishAll();
      leaving = true;
      app.quit();
    });
  }

  /** The app was started once more (UI-007): shows the window that is there, or a new one on macOS. */
  function show(): void {
    if (!mainWindow) return open();
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (inBackground) return;
    mainWindow.show();
    mainWindow.focus();
  }

  return {
    open,
    show,
    beforeQuit,
    current: () => mainWindow,
    /** Sends an event to the page, when there is one. */
    send: (channel: string, payload: unknown): void => mainWindow?.webContents.send(channel, payload),
    setUnsaved: (value: boolean): void => {
      unsaved = value;
    },
    setProgress: (progress: AppProgress): void => {
      if (mainWindow) showProgress(mainWindow, progress);
    },
  };
}
