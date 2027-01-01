/** Electron security baseline (ARC-014). See .claude/skills/electron-architecture/references/security.md. */
import { app, session, shell, type IpcMainInvokeEvent } from 'electron';
import { pathToFileURL } from 'node:url';
import { WEBSITE } from '../shared/website.ts';

/** For links in the page. */
const ALLOWED_EXTERNAL_HOSTS = new Set([new URL(WEBSITE).host, 'www.ibm.com']);

export function isAllowedExternalUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && ALLOWED_EXTERNAL_HOSTS.has(url.host);
  } catch {
    return false;
  }
}

/** Origin the app's own pages are served from: the dev server in development, the renderer folder when packaged. */
export function appOrigin(rendererDir: string): string {
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devUrl) return new URL(devUrl).origin;
  return pathToFileURL(rendererDir).href;
}

/** Every IPC handler runs only for the app's own top frame. */
export function assertTrustedSender(event: IpcMainInvokeEvent, origin: string): void {
  const url = event.senderFrame?.url ?? '';
  if (!url.startsWith(origin) || event.senderFrame?.parent) throw new Error('Untrusted IPC sender');
}

export function hardenSessions(): void {
  // Copying text is all the app needs: no camera, microphone, notifications, geolocation or reading the clipboard.
  const allowed = (permission: string): boolean => permission === 'clipboard-sanitized-write';
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => callback(allowed(permission)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed(permission));

  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (e) => e.preventDefault());
    contents.on('will-navigate', (e) => e.preventDefault());
    contents.setWindowOpenHandler(({ url }) => {
      if (isAllowedExternalUrl(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
  });
}
