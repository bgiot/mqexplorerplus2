# Security (ARC-013, ARC-014, NFR-020 to NFR-022)

The app holds queue manager credentials and can delete or move production messages. Treat the renderer as untrusted: if a message body or an XSS bug ever gets script running in it, it must not be able to reach Node, the file system or MQ except through the narrow `window.mqx` API.

## Window creation

Create every window through one factory in main, so the settings cannot drift:

```ts
// apps/desktop/src/main/windows.ts
import { BrowserWindow, shell } from 'electron';
import { join } from 'node:path';

export function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,   // ARC-014
      sandbox: true,            // ARC-014
      nodeIntegration: false,   // ARC-014
      webSecurity: true,
      webviewTag: false,
      spellcheck: false,
    },
  });

  // No new windows from the page; open allow-listed links in the OS browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  // The page never navigates away from the app.
  win.webContents.on('will-navigate', (event) => event.preventDefault());

  win.once('ready-to-show', () => win.show());
  return win;
}

function isAllowedExternalUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && ALLOWED_HOSTS.has(url.host); // e.g. github.com, ibm.com docs
  } catch {
    return false;
  }
}
```

Also, once at startup:

```ts
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (event) => event.preventDefault());
});
session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
session.defaultSession.setPermissionCheckHandler(() => false);
```

The app needs no camera, microphone, notifications from the page, geolocation or clipboard-read permission. If a feature needs one, allow that single permission for the app origin only, and say why in a comment.

## Loading the UI

- Development: the electron-vite dev server URL, only when `!app.isPackaged`.
- Production: files from inside the asar, through `loadFile` or a custom `app://` scheme registered with `protocol.registerSchemesAsPrivileged` (`standard: true, secure: true`) and served with `protocol.handle`. Never load `http(s)://` content.
- `protocol.handle` must resolve paths inside the app's renderer folder only; reject `..` and absolute paths.

## Content Security Policy

Set it in the renderer `index.html` (and, for `app://`, as a response header):

```
default-src 'self';
script-src 'self';
style-src 'self' 'unsafe-inline';
img-src 'self' data:;
font-src 'self' data:;
worker-src 'self' blob:;
connect-src 'self';
object-src 'none';
base-uri 'none';
frame-ancestors 'none';
form-action 'none'
```

- `style-src 'unsafe-inline'` and `worker-src blob:` are what Monaco needs; bundle Monaco locally, never from a CDN.
- No `unsafe-eval`. If a library needs it, replace the library or isolate it, and raise it in review.
- Dev mode may add the Vite dev server origin and `ws:` to `connect-src`, in dev only.

## Rendering untrusted content

Message bodies, queue descriptions and parser output are untrusted.

- Show text through React text nodes or Monaco. Never `dangerouslySetInnerHTML` with message content.
- XML/JSON viewers format text; they never render it as HTML or follow external entities or links.
- The parser reads `.mpd` files with a parser that has DTD and external entities disabled.

## IPC sender checks

Every `ipcMain.handle` checks that the call comes from the app's own frame before validating the payload:

```ts
function assertTrustedSender(event: Electron.IpcMainInvokeEvent): void {
  const url = event.senderFrame?.url ?? '';
  if (!url.startsWith(APP_ORIGIN)) throw new Error('Untrusted IPC sender');
}
```

The contract wrapper in [ipc-and-workers.md](ipc-and-workers.md) does this for every channel, so handlers cannot forget it.

## Secrets (ARC-013, NFR-021)

- Store passwords and keystore passphrases only with `safeStorage.encryptString` and keep the ciphertext in the settings store (spec 09).
- Check `safeStorage.isEncryptionAvailable()`. On Linux, if `safeStorage.getSelectedStorageBackend()` returns `basic_text`, there is no keyring: do not offer "remember password", and tell the user why.
- Decrypt in main only at connect time, pass the clear value straight to the worker, and drop the reference. Never send it back to the renderer, not even masked.
- Log redaction: the logger has a deny-list (`password`, `passphrase`, `MQCSP`, `CspPassword`...) and a unit test proving a connect request never logs those fields. Never log message bodies.

## Electron fuses and runtime hardening

Flip fuses at package time (electron-builder `electronFuses` config, or `@electron/fuses` in an `afterPack` hook):

| Fuse | Value |
|---|---|
| `RunAsNode` | off |
| `EnableNodeOptionsEnvironmentVariable` | off |
| `EnableNodeCliInspectArguments` | off |
| `EnableEmbeddedAsarIntegrityValidation` | on |
| `OnlyLoadAppFromAsar` | on |
| `EnableCookieEncryption` | on |

Also:

- Keep Electron on a supported major version (NFR-020); update with each security release.
- `pnpm audit` in CI; review every new runtime dependency, especially in main, preload and worker.
- No telemetry; crash reporting only opt-in (NFR-022).
- Run Electron's security checklist (electronjs.org/docs/latest/tutorial/security) before each release and record the result in the release PR.
