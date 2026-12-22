/** Application menu (spec 10 §2). Commands that need the page are sent to it as a MenuCommand. */
import { app, Menu, type MenuItemConstructorOptions } from 'electron';
import { describeRecent } from '../shared/recent.ts';
import type { MenuCommand, RecentConnection } from '../shared/types.ts';

export function installMenu(options: {
  recentConnections: readonly RecentConnection[];
  canLocal: boolean;
  canRemote: boolean;
  send: (command: MenuCommand) => void;
  clearRecent: () => void;
  openGuide: () => void;
  openLogs: () => void;
}): void {
  const { recentConnections, send } = options;
  const mac = process.platform === 'darwin';
  const settings: MenuItemConstructorOptions = { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => send({ type: 'settings' }) };
  // & marks a keyboard mnemonic in menu labels; host and user names must show as they are.
  const literal = (text: string) => text.replaceAll('&', '&&');

  const importV1: MenuItemConstructorOptions = { label: 'Import Settings of MQ Explorer Plus 1…', click: () => send({ type: 'importV1' }) };

  const recent: MenuItemConstructorOptions[] = recentConnections.map((r) => {
    const { title, detail } = describeRecent(r);
    return { label: literal(`${title} — ${detail}`), click: () => send({ type: 'openRecent', id: r.id }) };
  });

  const template: MenuItemConstructorOptions[] = [
    ...(mac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' },
              { type: 'separator' },
              settings,
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'Open Local Queue Manager…',
          accelerator: 'CmdOrCtrl+O',
          enabled: options.canLocal, // UI-011
          click: () => send({ type: 'open', target: 'queueManager', mode: 'local' }),
        },
        {
          label: 'Open Remote Queue Manager…',
          accelerator: 'CmdOrCtrl+Shift+O',
          enabled: options.canRemote,
          click: () => send({ type: 'open', target: 'queueManager', mode: 'remote' }),
        },
        {
          label: 'Open Local Queue…',
          accelerator: mac ? 'Cmd+Shift+L' : 'Ctrl+Q',
          enabled: options.canLocal,
          click: () => send({ type: 'open', target: 'queue', mode: 'local' }),
        },
        {
          label: 'Open Remote Queue…',
          accelerator: mac ? 'Cmd+Shift+R' : 'Ctrl+Shift+Q',
          enabled: options.canRemote,
          click: () => send({ type: 'open', target: 'queue', mode: 'remote' }),
        },
        {
          label: 'Recent Connections',
          enabled: recent.length > 0,
          submenu: [...recent, { type: 'separator' }, { label: 'Clear History', click: options.clearRecent }],
        },
        { type: 'separator' },
        importV1,
        ...(mac ? [] : ([{ type: 'separator' }, { role: 'quit', label: 'Exit' }] satisfies MenuItemConstructorOptions[])),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        ...(mac ? [] : ([{ type: 'separator' }, settings] satisfies MenuItemConstructorOptions[])),
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        // Reloading the page would lose the open documents, so it exists in development only.
        ...(app.isPackaged ? [] : ([{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }] satisfies MenuItemConstructorOptions[])),
      ],
    },
    { label: 'Tools', submenu: [{ label: 'Parser Editor…', click: () => send({ type: 'parserEditor' }) }] },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'User Guide', click: options.openGuide },
        { label: 'Open Log Folder', click: options.openLogs }, // NFR-032
        ...(mac ? [] : ([{ type: 'separator' }, { role: 'about', label: 'About MQ Explorer Plus 2' }] satisfies MenuItemConstructorOptions[])),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
