import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createWebServer, type IncomingHttpHeaders } from 'node:http';
import { createConnection, createServer, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import electronPath from 'electron';

const appDir = join(__dirname, '..');
const host = process.env['MQX_E2E_HOST'];
const adminPassword = process.env['MQX_E2E_ADMIN_PASSWORD'] ?? '';

let app: ElectronApplication;
let page: Page;
let userData: string;

// The window is invisible, to leave the person running the tests in peace. On Linux an invisible window draws 1.5 frames
// a second and every click waits for frames, so on the virtual screen of CI it is shown.
const invisible = !process.env['MQX_E2E_SHOW'] && !(process.platform === 'linux' && process.env['CI']);

async function start(env: Record<string, string> = {}) {
  // Own user data folder: tests never touch the settings of the person running them.
  // colorScheme: null keeps Playwright from forcing a light scheme, so the app's own theme switch is tested.
  app = await electron.launch({
    // The window may be behind others, or invisible: keep it running at full speed.
    args: [appDir, `--user-data-dir=${userData}`, '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--use-mock-keychain'],
    colorScheme: null,
    // MQX_VERSIONS_URL: no test asks the real website; nothing answers here.
    // MQCCSID: the app must not follow a character set meant for other programs (ARC-025); with this one, EBCDIC, no name would be right.
    env: { ...process.env, MQCCSID: '500', MQX_VERSIONS_URL: 'http://127.0.0.1:9/versions.json', ELECTRON_RENDERER_URL: '', LOCALAPPDATA: userData, MQX_BACKGROUND: invisible ? '1' : '', ...env },
  });
  page = await app.firstWindow();
  // The window is created hidden and shown on ready-to-show; screenshots fail until it is visible.
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() ?? false), { timeout: 30_000 })
    .toBe(true);
  // Real dialogs would wait for the person running the tests. The question on exit gets a yes.
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = () => Promise.resolve({ response: 0, checkboxChecked: false });
  });
}

/** Notes the cursor over a part of the Start page, and over its disabled button, each time that part becomes busy. */
async function watchBusyCursor(selector: string) {
  await page.evaluate((part) => {
    const el = document.querySelector(part);
    if (!el) throw new Error(`No ${part}`);
    const seen: string[] = [];
    new MutationObserver(() => {
      const button = el.querySelector('button:disabled');
      if (el.getAttribute('aria-busy') === 'true' && button) seen.push([el, button].map((e) => getComputedStyle(e).cursor).join(' '));
    }).observe(el, { attributeFilter: ['aria-busy'] });
    Object.assign(window, { busyCursors: seen });
  }, selector);
  return () => page.evaluate(() => (window as unknown as { busyCursors: string[] }).busyCursors);
}

/** The file manager would open in front of the person running the tests. Returns what it was asked to show. */
async function watchShownFiles(): Promise<() => Promise<string[]>> {
  await app.evaluate(({ shell }) => {
    const files: string[] = [];
    Object.assign(globalThis, { shownFiles: files });
    shell.showItemInFolder = (path) => void files.push(path);
  });
  return () => app.evaluate(() => (globalThis as unknown as { shownFiles: string[] }).shownFiles);
}

/** The browser would open in front of the person running the tests. After this, `opened` tells what it was asked to open. */
const watchBrowser = () =>
  app.evaluate(({ shell }) => {
    const opened: string[] = [];
    Object.assign(globalThis, { opened });
    shell.openExternal = (address) => Promise.resolve(void opened.push(address));
  });
const opened = () => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened);

/** Clicks an item of the application menu. */
const menu = (...path: string[]) =>
  app.evaluate(({ Menu }, labels) => {
    let items = Menu.getApplicationMenu()?.items ?? [];
    let item: Electron.MenuItem | undefined;
    for (const label of labels) {
      item = items.find((i) => i.label.startsWith(label));
      items = item?.submenu?.items ?? [];
    }
    if (!item) throw new Error(`No menu item ${labels.join(' > ')}`);
    item.click();
  }, path);

/** Whether Refresh and Reload can be used in the View menu. */
const readAgainItems = () => app.evaluate(({ Menu }) => ['refresh', 'reload'].map((id) => Menu.getApplicationMenu()?.getMenuItemById(id)?.enabled));

/** UI-080 */
const checkForUpdates = () => menu(process.platform === 'darwin' ? '' : 'Help', 'Check for Updates');

/** On macOS it is in the first menu, which has the name of the app (spec 10 §2). */
const openSettings = () => menu(process.platform === 'darwin' ? '' : 'Edit', 'Settings');

interface TestMessage {
  text?: string;
  base64?: string;
  format?: string;
  ccsid?: number;
  priority?: number;
  /** Message ID, 48 hexadecimal digits */
  id?: string;
  count?: number;
}

function runHelper(script: string, input: unknown) {
  const bundled = join(appDir, 'resources/mq-client/linux-x64/lib64');
  const lib = existsSync(bundled) && process.platform === 'linux' ? bundled : '/opt/mqm/lib64';
  execFileSync(process.execPath, [join(__dirname, script)], {
    input: JSON.stringify(input),
    env: { ...process.env, MQIJS_PREFER_INSTALLED_LIBRARY: '1', LD_LIBRARY_PATH: lib, DYLD_LIBRARY_PATH: lib },
  });
}

const putMessages = (queue: string, messages: TestMessage[]) => runHelper('put-messages.mjs', { queue, messages });
/** A command that starts with "-" may fail. */
const mqsc = (...commands: string[]) => runHelper('mqsc.mjs', commands);

test.beforeEach(async () => {
  userData = mkdtempSync(join(tmpdir(), 'mqx-e2e-'));
  await start();
});

test.afterEach(async () => {
  await app.close();
  rmSync(userData, { recursive: true, force: true });
});

test('starts with the security baseline and reports the MQ client state (ARC-014, ARC-021)', async () => {
  await expect(page).toHaveTitle('MQ Explorer Plus 2');
  expect(await app.evaluate((electron) => electron.app.name)).toBe('MQ Explorer Plus 2');
  const client = page.getByRole('contentinfo').getByText(/IBM MQ client/u);
  await expect(client).toBeVisible();
  // The version follows a little later (ARC-022).
  const status = await page.evaluate(() => window.mqx.getStatus());
  if (status.remoteClient) await expect(client).toHaveText(/: (?:bundled|installed) \d+(?:\.\d+){3}$/u, { timeout: 15_000 });
  // The page has no Node access and only the narrow API.
  const probe = await page.evaluate(() => ({
    require: typeof (globalThis as { require?: unknown }).require,
    process: typeof (globalThis as { process?: unknown }).process,
    api: Object.keys(window.mqx).sort(),
  }));
  expect(probe.require).toBe('undefined');
  expect(probe.process).toBe('undefined');
  expect(probe.api).toEqual([
    'browseNext',
    'cancelConnecting',
    'changeChannel',
    'changeListener',
    'changeQueue',
    'checkForUpdates',
    'chooseConnectionFile',
    'chooseDumpSource',
    'chooseDumpTarget',
    'chooseExportTarget',
    'chooseMqClientFolder',
    'chooseParser',
    'choosePutFile',
    'chooseTextFile',
    'clearRecentConnections',
    'closeQueueManager',
    'declineV1',
    'deleteMessages',
    'describeObjects',
    'emptyQueue',
    'exportMessages',
    'findQueues',
    'finishExport',
    'forwardMessages',
    'getQueueParser',
    'getSettings',
    'getStatus',
    'importV1',
    'listObjects',
    'matchBodies',
    'onConnectionLost',
    'onMenuCommand',
    'onSettingsChanged',
    'openQueueManager',
    'openRelease',
    'putFile',
    'putMessages',
    'readMessage',
    'readProperties',
    'reconnect',
    'rememberQueue',
    'saveParser',
    'saveSettings',
    'setProgress',
    'setReadAgain',
    'setUnsaved',
    'showFile',
    'skipVersion',
    'startBrowse',
    'startDump',
    'startExport',
    'stepDump',
    'stopBrowse',
    'stopDump',
  ]);
  await page.screenshot({ path: 'test-results/welcome.png' });
});

test('switches between light, dark and system themes (SET-002)', async () => {
  const chooseTheme = async (theme: string) => {
    await openSettings();
    await page.getByLabel('Theme').selectOption(theme);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await chooseTheme('dark');
  await expect.poll(() => page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(true);
  expect(await background()).toBe('rgb(21, 24, 30)');
  await page.screenshot({ path: 'test-results/dark.png' });
  await chooseTheme('light');
  await expect.poll(() => page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(false);
  expect(await background()).toBe('rgb(246, 247, 249)');
  // Invalid values never reach nativeTheme.
  expect(await page.evaluate(() => window.mqx.getSettings().then(({ settings }) => window.mqx.saveSettings({ ...settings, theme: 'purple' as 'dark' })))).toMatchObject({ ok: false });
  await chooseTheme('system');
  await expect.poll(() => page.evaluate(() => window.mqx.getSettings().then((s) => s.settings.theme))).toBe('system');
});

test('saves settings, applies them at once and keeps them (SET-001, SET-010)', async () => {
  await openSettings();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  const save = dialog.getByRole('button', { name: 'Save' });
  await dialog.getByLabel('Default port').fill('99999');
  await expect(dialog.getByText('Enter a whole number from 1 to 65535')).toBeVisible();
  await save.click();
  await expect(dialog.getByLabel('Default port')).toBeFocused(); // still open, nothing saved (UI-040)
  await dialog.getByLabel('MQ client').selectOption('Other folder');
  await dialog.getByLabel('Default port').fill('1');
  await save.click();
  await expect(dialog.getByRole('button', { name: 'Browse…' })).toBeFocused();
  await dialog.getByLabel('MQ client').selectOption('Automatic (bundled if available)');
  await dialog.getByLabel('Default port').fill('1515');
  await dialog.getByLabel('Default channel').fill('APP.SVRCONN');
  await page.screenshot({ path: 'test-results/settings.png' });
  await save.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel('Port')).toHaveValue('1515');

  await app.close();
  await start();
  await expect(page.getByLabel('Port')).toHaveValue('1515');
  await expect(page.getByLabel('Channel')).toHaveValue('APP.SVRCONN');
  // A library folder must come from the native dialog, not from the page.
  const result = await page.evaluate(() =>
    window.mqx.getSettings().then(({ settings }) => window.mqx.saveSettings({ ...settings, mqClient: { mode: 'custom', path: '/tmp/evil' } })),
  );
  expect(result).toMatchObject({ ok: false });
});

test('reports a corrupt settings file and starts with defaults (SET-012)', async () => {
  await app.close();
  writeFileSync(join(userData, 'settings.json'), '{ broken');
  const secrets = '{"version":1,"entries":{"00":"eA=="}}';
  writeFileSync(join(userData, 'secrets.bin'), secrets);
  await start();
  await expect(page.getByRole('alert').filter({ hasText: 'settings.corrupt-' })).toBeVisible();
  await expect(page.getByLabel('Port')).toHaveValue('1414');
  // The saved passwords stay for when the old file is put back, but not longer than until the next start.
  expect(readFileSync(join(userData, 'secrets.bin'), 'utf8')).toBe(secrets);
  await app.close();
  await start();
  await expect(page.getByLabel('Port')).toHaveValue('1414');
  expect(readFileSync(join(userData, 'secrets.bin'), 'utf8')).toBe('{"version":1,"entries":{}}');
});

test('fills in the form from a recent connection, in the list and the menu (CON-032)', async () => {
  await app.close();
  const recent = (id: string, extra: object) => ({
    id,
    kind: 'remoteManager',
    queueManager: id,
    filter: { prefix: 'APP.' },
    host: '127.0.0.1',
    port: 1,
    channel: 'C',
    lastUsed: '2026-01-01T00:00:00.000Z',
    ...extra,
  });
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({ schemaVersion: 1, settings: {}, recentConnections: [recent('QMA', { userId: 'app' }), recent('QMB', {})] }),
  );
  await start();
  // With a user ID a password is needed: the form is filled in and nothing connects yet.
  await page.getByRole('button', { name: /QMA/u }).click();
  await expect(page.getByLabel('Queue manager', { exact: true })).toHaveValue('QMA');
  await expect(page.getByRole('textbox', { name: 'Name prefix' })).toHaveValue('APP.');
  await expect(page.getByLabel('Password', { exact: true })).toBeFocused();
  // Without one all is there: Enter connects. Port 1 refuses.
  await menu('File', 'Recent Connections', 'QMB');
  await expect(page.getByLabel('Queue manager', { exact: true })).toHaveValue('QMB');
  await expect(page.getByLabel('Host')).toHaveValue('127.0.0.1');
  if ((await page.evaluate(() => window.mqx.getStatus())).remoteClient !== null) {
    await expect(page.locator('form').getByRole('button', { name: 'Open' })).toBeFocused();
    await expect(page.locator('form').getByRole('alert')).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(page.locator('form').getByRole('alert')).toBeVisible({ timeout: 60_000 });
    // CON-072: on macOS a missing permission looks like a wrong host, but never for this computer.
    const hint = page.getByText('Privacy & Security > Local Network');
    await expect(hint).toHaveCount(0);
    if (process.platform === 'darwin') {
      await page.getByLabel('Host').fill('0.0.0.0'); // this computer as well, which the app does not know
      await page.keyboard.press('Enter');
      await expect(hint).toBeVisible({ timeout: 60_000 });
      await page.screenshot({ path: 'test-results/local-network.png' });
    }
  }
  await menu('File', 'Recent Connections', 'Clear History');
  await expect(page.getByText('Recent connections')).toHaveCount(0);
});

test('locks the Start page while it connects, which can be cancelled (UI-031, CON-010)', async () => {
  const { remoteClient } = await page.evaluate(() => window.mqx.getStatus());
  test.skip(remoteClient === null, 'needs an MQ client');
  // Takes the connection and never answers, like a queue manager that hangs.
  const sockets: Socket[] = [];
  const silent = createServer((socket) => void sockets.push(socket.on('error', () => undefined)));
  await new Promise<void>((done) => silent.listen(0, '127.0.0.1', done));
  try {
    const form = page.locator('form.connect');
    const channel = form.getByLabel('Channel');
    await form.getByLabel('Remote').check();
    await form.getByLabel('Queue manager', { exact: true }).fill('QM1');
    await form.getByLabel('Host').fill('127.0.0.1');
    await form.getByLabel('Port').fill(String((silent.address() as AddressInfo).port));
    await channel.fill('C');
    await channel.press('Enter');
    await expect(form.getByRole('button', { name: 'Connecting…' })).toBeVisible();
    await expect.poll(() => sockets.length).toBeGreaterThan(0);
    // Nothing but Cancel takes the mouse or the keyboard.
    const enabled = () => page.locator('.start-page').evaluate((el) => [...el.querySelectorAll<HTMLElement>(':is(input, select, textarea, button):enabled')].map((e) => e.innerText));
    expect(await enabled()).toEqual(['Cancel']);
    await channel.click({ force: true });
    await page.keyboard.type('X');
    await expect(channel).toHaveValue('C');
    expect(await channel.evaluate((el) => getComputedStyle(el).cursor)).toBe('wait');
    await page.screenshot({ path: 'test-results/connecting.png' });
    // The fields fill the form, under their names, and stay inside it.
    expect(await form.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    const [formBox, channelBox] = [await form.boundingBox(), await channel.boundingBox()];
    expect(channelBox?.width).toBeGreaterThan((formBox?.width ?? 0) * 0.9);
    // Cancel ends the attempt at once. The form stays as it was, without an error.
    const workers = () => app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics().filter((m) => m.name?.startsWith('MQ worker')).length);
    expect(await workers()).toBe(1);
    await form.getByRole('button', { name: 'Cancel' }).click();
    await expect(form.getByRole('button', { name: 'Open' })).toBeEnabled({ timeout: 2000 });
    await expect(channel).toHaveValue('C');
    await expect(channel).toBeFocused();
    await expect(form.getByRole('alert')).toHaveCount(0);
    await expect(form.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
    await expect.poll(workers).toBe(0);
    await channel.press('Enter');
    await expect(form.getByRole('button', { name: 'Connecting…' })).toBeVisible();
    // Still locked after a look at another tab, and the menu starts nothing else.
    await menu('Tools', 'Parser Editor');
    await menu('File', 'Open Remote Queue Manager…');
    await expect(form.getByRole('button', { name: 'Connecting…' })).toBeDisabled();
    await expect(channel).toBeDisabled();
    await expect(channel).toHaveValue('C');
    // When it fails while another tab is in front, the Start page comes back with the error, and with what was typed.
    await page.getByRole('tab', { name: /parser/iu }).click();
    await expect(form).toBeHidden();
    await expect.poll(() => sockets.length).toBeGreaterThan(1);
    for (const socket of sockets) socket.destroy();
    await expect(form.getByRole('alert')).toBeVisible({ timeout: 30_000 });
    await expect(channel).toBeEnabled();
    await expect(channel).toHaveValue('C');
    await page.screenshot({ path: 'test-results/connect-failed.png' });

    // A recent connection only fills in the form; Open then connects, and Cancel leaves it filled in.
    await app.close();
    const { port } = silent.address() as AddressInfo;
    const connection = { id: 'QMC', kind: 'remoteManager', queueManager: 'QMC', filter: { prefix: '' }, host: '127.0.0.1', port, channel: 'C', lastUsed: '2026-01-01T00:00:00.000Z' };
    writeFileSync(join(userData, 'settings.json'), JSON.stringify({ schemaVersion: 1, settings: {}, recentConnections: [connection] }));
    await start();
    const refilled = page.locator('form.connect'); // of the new window
    const before = sockets.length;
    await page.locator('.recent').getByRole('button', { name: /QMC/u }).click();
    await expect(refilled.getByLabel('Port')).toHaveValue(String(port));
    await expect(refilled.getByRole('button', { name: 'Open' })).toBeFocused();
    expect(await workers()).toBe(0);
    expect(sockets).toHaveLength(before);
    await refilled.getByRole('button', { name: 'Open' }).click();
    await expect.poll(() => sockets.length).toBeGreaterThan(before);
    expect(await enabled()).toEqual(['Cancel']); // the list waits too
    await page.screenshot({ path: 'test-results/connecting-recent.png' });
    await refilled.getByRole('button', { name: 'Cancel' }).click();
    await expect(refilled.getByLabel('Queue manager', { exact: true })).toHaveValue('QMC');
    await expect(page.getByRole('alert')).toHaveCount(0);
  } finally {
    for (const socket of sockets) socket.destroy();
    silent.close();
  }
});

test('rejects invalid input in main, whatever the page sends (ARC-030)', async () => {
  const result = await page.evaluate(() =>
    window.mqx.openQueueManager({ params: { kind: 'remote', queueManager: 'QM1', host: '', port: 0, channel: '' }, filter: { kind: 'prefix', prefix: '' }, target: 'queueManager' }),
  );
  expect(result).toMatchObject({ ok: false, error: { message: 'Invalid request' } });
  const release = await page.evaluate(() => window.mqx.openRelease('1.0.0/../../../../evil', 'notes'));
  expect(release).toMatchObject({ ok: false, error: { message: 'Invalid request' } });
});

test('opens the user guide on the website, and no other site for the page (ARC-014, NFR-042)', async () => {
  await watchBrowser();
  await menu('Help', 'User Guide');
  await expect.poll(opened).toEqual(['https://bgiot.github.io/mqexplorerplus2/user-guide/']);
  await page.evaluate(() => {
    for (const address of ['https://evil.example/', 'http://bgiot.github.io/', 'https://bgiot.github.io.evil.example/', 'https://www.ibm.com/']) window.open(address);
  });
  await expect.poll(opened).toEqual(['https://bgiot.github.io/mqexplorerplus2/user-guide/', 'https://www.ibm.com/']);
});

test('tells about a new version, without a word about the user (ARC-042, UI-080)', async () => {
  let versions: string[] | undefined = ['99.0.0', '99.1.0-rc.1', '0.0.1', '<b>99.9.9</b>'];
  const asked: IncomingHttpHeaders[] = [];
  const answer = Promise.withResolvers<undefined>();
  const website = createWebServer(async (request, response) => {
    asked.push(request.headers);
    await answer.promise;
    response.writeHead(versions ? 200 : 503, { 'Content-Type': 'application/json', 'Set-Cookie': 'id=1' }).end(JSON.stringify({ versions }));
  });
  await new Promise<void>((done) => website.listen(0, '127.0.0.1', done));
  const env = { MQX_VERSIONS_URL: `http://127.0.0.1:${(website.address() as AddressInfo).port}/versions.json` };
  const line = () => page.getByRole('status').filter({ hasText: 'is available.' });
  const again = async () => {
    await app.close();
    await start(env);
    await watchBrowser();
  };
  const choose = async (label: string, on: boolean) => {
    await openSettings();
    await page.getByLabel(label).setChecked(on);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  try {
    await expect(line()).toHaveCount(0); // nothing answered, and nothing is said about it
    const { version: installed } = await page.evaluate(() => window.mqx.getStatus());

    // The answer comes while another tab is open: the line lies over it, and nothing moves or loses the focus.
    await again();
    await menu('Tools', 'Parser Editor');
    const sample = page.getByLabel('Message sample');
    await sample.fill('typing');
    await expect.poll(() => asked.length).toBe(1);
    await expect(line()).toHaveCount(0);
    const places = () => page.evaluate(() => JSON.stringify(Array.from(document.querySelectorAll('.doc-tabs, main, main textarea, footer'), (e) => e.getBoundingClientRect())));
    const before = await places();
    answer.resolve(undefined);
    await expect(line()).toContainText(/Version 99\.\S+ (?:\(pre-release\) )?is available\. You have /u);
    expect(await places()).toBe(before);
    // Over the full width, with the text and then the buttons at the left. Only closing is at the right end.
    const bar = await line().boundingBox();
    const inner = await page.evaluate(() => innerWidth);
    expect([bar?.x, (bar?.x ?? 0) + (bar?.width ?? 0)]).toEqual([16, inner - 16]);
    const [text, first, close] = await Promise.all([line().locator('.text'), line().getByRole('button', { name: "What's new" }), line().getByRole('button', { name: 'Close' })].map((part) => part.boundingBox()));
    expect(text?.x).toBeLessThan(60);
    expect((first?.x ?? 0) - (text?.x ?? 0) - (text?.width ?? 0)).toBeCloseTo(12, 0);
    expect(inner - (close?.x ?? 0) - (close?.width ?? 0)).toBeLessThan(40);
    await expect(sample).toBeFocused();
    await page.screenshot({ path: 'test-results/new-version-other-tab.png' });
    await page.getByRole('tab', { name: 'Start' }).click();
    await line().getByRole('button', { name: 'Close' }).click();
    await expect(line()).toHaveCount(0);
    await page.getByRole('tab', { name: 'Parser Editor' }).click();
    await expect(line()).toHaveCount(0);

    await again(); // closed, not skipped
    await expect(line()).toBeVisible();
    await openSettings();
    await expect(page.getByLabel('Also tell me about pre-releases')).toBeChecked({ checked: installed.includes('-') });
    await page.getByRole('button', { name: 'Cancel' }).click();
    await choose('Also tell me about pre-releases', true);
    await expect(line()).toContainText(`Version 99.1.0-rc.1 (pre-release) is available. You have ${installed}.`);
    await choose('Also tell me about pre-releases', false);
    await expect(line()).toContainText('Version 99.0.0 is available.');
    await page.screenshot({ path: 'test-results/new-version.png' });
    await line().getByRole('button', { name: "What's new" }).click();
    await line().getByRole('button', { name: 'Download' }).click();
    const releases = 'https://github.com/bgiot/mqexplorerplus2/releases';
    const installer = { win32: 'win-x64.exe', darwin: 'mac-arm64.dmg' }[process.platform as string];
    await expect.poll(opened).toEqual([`${releases}/tag/v99.0.0`, installer ? `${releases}/download/v99.0.0/MQ-Explorer-Plus-2-99.0.0-${installer}` : `${releases}/tag/v99.0.0`]);
    await expect(line()).toHaveCount(0);

    await again(); // on the same day: what was found is still known
    await expect(line()).toBeVisible();
    await line().getByRole('button', { name: 'Skip this version' }).click();
    await expect(line()).toHaveCount(0);
    expect(asked).toHaveLength(1);

    await checkForUpdates();
    const found = page.getByRole('dialog', { name: 'Version 99.0.0 is available' }); // also when it was skipped
    await expect(found).toContainText(`You have ${installed}.`);
    await page.screenshot({ path: 'test-results/new-version-found.png' });
    await found.getByRole('button', { name: 'Download' }).click();
    await expect(found).toHaveCount(0);
    await expect.poll(opened).toHaveLength(1);
    await expect(line()).toHaveCount(0);

    versions = undefined;
    await checkForUpdates();
    const failed = page.getByRole('dialog', { name: 'Could not check for updates' });
    await expect(failed.getByRole('alert')).toHaveText('The website did not give a list of versions (HTTP status 503).');
    await page.screenshot({ path: 'test-results/new-version-failed.png' });
    versions = ['0.0.1', '99.1.0-rc.1'];
    await failed.getByRole('button', { name: 'Try again' }).click();
    const none = page.getByRole('dialog', { name: installed.includes('-') ? 'No new final version' : 'You have the latest version' });
    await expect(none).toContainText(installed);
    await page.screenshot({ path: 'test-results/new-version-none.png' });
    await none.getByRole('button', { name: 'Close' }).click();

    versions = ['99.0.1'];
    await checkForUpdates();
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await expect(line()).toContainText('Version 99.0.1 is available.');
    await choose('Look for new versions', false);
    await expect(line()).toHaveCount(0);

    for (const headers of asked) {
      expect(headers).toMatchObject({ 'user-agent': 'MQ Explorer Plus 2', 'accept-language': 'en' });
      expect(headers.cookie).toBeUndefined();
      expect(JSON.stringify(headers)).not.toContain(installed);
    }
  } finally {
    website.closeAllConnections();
    website.close();
  }

  // Without any answer.
  await checkForUpdates();
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText('The website did not answer. Is this computer connected to the internet?');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
});

/** Answers the next native file dialogs with this path. */
const answerFileDialogs = (path: string) =>
  app.evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [filePath] });
    dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath });
  }, path);

test('remembers the place of the window, and stays in view when its screen is gone (UI-005)', async () => {
  const file = join(userData, 'window-state.json');
  const read = () => JSON.parse(readFileSync(file, 'utf8')) as unknown;
  const bounds = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getNormalBounds());
  const area = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea);
  const wanted = { x: area.x + 40, y: area.y + 30, width: 900, height: 600 };
  await app.evaluate(({ BrowserWindow }, b) => BrowserWindow.getAllWindows()[0]?.setBounds(b), wanted);
  // It is saved without waiting for the end of the app.
  await expect.poll(() => (existsSync(file) ? read() : undefined)).toEqual({ ...wanted, maximized: false });
  await app.close();
  await start();
  expect(await bounds()).toEqual(wanted);
  await app.close();

  // As if it was on a second screen, far to the right.
  const away = { x: 50_000, y: 100, width: 900, height: 600, maximized: false };
  writeFileSync(file, JSON.stringify(away));
  await start();
  const shown = await bounds();
  expect(shown).toMatchObject({ width: 900, height: 600 });
  expect(shown?.x).toBeGreaterThanOrEqual(area.x);
  expect((shown?.x ?? 0) + 900).toBeLessThanOrEqual(area.x + area.width);
  await app.close();
  expect(read()).toEqual(away); // not moved: it can go back there
  await start();
  await app.evaluate(({ BrowserWindow }, b) => BrowserWindow.getAllWindows()[0]?.setBounds(b), wanted);
  await app.close(); // at once: closing saves too
  expect(read()).toEqual({ ...wanted, maximized: false });

  // Without a window manager, as in CI on Linux, nothing can be maximized.
  if (process.platform !== 'linux') {
    writeFileSync(file, JSON.stringify({ ...away, maximized: true }));
    await start();
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isMaximized())).toBe(true);
  } else {
    await start();
  }
});

test('moves tabs, and keeps Start first (UI-023)', async () => {
  const tabs = page.getByRole('tab', { name: 'Parser Editor' });
  for (let i = 1; i <= 3; i++) {
    await menu('Tools', 'Parser Editor');
    await expect(tabs).toHaveCount(i);
  }
  // The last one is active, and is told apart by that.
  const start = page.getByRole('tab', { name: 'Start' });
  const expectOrder = async (selected: boolean[]) => {
    for (const [i, value] of selected.entries()) await expect(tabs.nth(i)).toHaveAttribute('aria-selected', String(value));
    await expect(page.getByRole('tablist', { name: 'Open documents' }).getByRole('tab').first()).toHaveText('Start');
  };
  await expectOrder([false, false, true]);
  await tabs.nth(2).dragTo(start);
  await expectOrder([true, false, false]);

  // The line shows the place; outside the tab bar nothing happens.
  const middle = async (i: number) => {
    const box = await tabs.nth(i).boundingBox();
    if (!box) throw new Error('No tab');
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, right: box.x + box.width };
  };
  const first = await middle(0);
  const second = await middle(1);
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  await page.mouse.move(second.x, second.y, { steps: 5 });
  await page.mouse.move(second.right - 5, second.y, { steps: 3 });
  await expect(page.locator('.doc-tab').nth(2)).toHaveClass(/drop-before/u);
  await page.screenshot({ path: 'test-results/move-tab.png' });
  await page.mouse.move(300, 400, { steps: 5 });
  await expect(page.locator('.drop-before, .drop-after')).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator('.dragged')).toHaveCount(0);
  await expectOrder([true, false, false]);

  await start.dragTo(tabs.nth(2));
  await expectOrder([true, false, false]);

  const items = async (tab: typeof start, enabled: { left: boolean; right: boolean }) => {
    await tab.click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Move Left' })).toBeEnabled({ enabled: enabled.left });
    await expect(page.getByRole('menuitem', { name: 'Move Right' })).toBeEnabled({ enabled: enabled.right });
  };
  await items(start, { left: false, right: false });
  await page.keyboard.press('Escape');
  await items(tabs.nth(0), { left: false, right: true });
  await page.getByRole('menuitem', { name: 'Move Right' }).click();
  await expectOrder([false, true, false]);
  await items(tabs.nth(1), { left: true, right: true });
  await page.getByRole('menuitem', { name: 'Move Right' }).click();
  await expectOrder([false, false, true]);
  await items(tabs.nth(2), { left: true, right: false });
  await page.getByRole('menuitem', { name: 'Move Left' }).click();
  await expectOrder([false, true, false]);
});

test('runs once per data folder, and shows its window when it is started again (UI-007)', async () => {
  const startAgain = () =>
    new Promise<void>((resolve, reject) => {
      const args = [appDir, `--user-data-dir=${userData}`, '--use-mock-keychain'];
      // As Playwright does: the sandbox needs a set-up that a Linux computer for tests does not have.
      if (process.platform === 'linux') args.push('--no-sandbox');
      execFile(electronPath, args, { env: { ...process.env, ELECTRON_RENDERER_URL: '', MQX_BACKGROUND: '1' }, timeout: 30_000 }, (error) => (error ? reject(error) : resolve()));
    });
  const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  const starts = () => readdirSync(join(userData, 'logs')).flatMap((f) => readFileSync(join(userData, 'logs', f), 'utf8').match(/::MQ Explorer Plus 2 /gu) ?? []);
  expect(starts()).toHaveLength(1);
  await startAgain();
  expect(await windows()).toBe(1);
  expect(starts()).toHaveLength(1); // it ended before it did anything
  if (process.platform !== 'darwin') return;
  // On macOS the app goes on without a window.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
  await expect.poll(windows).toBe(0);
  await startAgain();
  await expect.poll(windows).toBe(1);
});

test('has a tab menu, asks before leaving, and keeps a log (UI-021, CON-062, NFR-030)', async () => {
  const tabs = page.getByRole('tab', { name: 'Parser Editor' });
  for (let i = 1; i <= 3; i++) {
    await menu('Tools', 'Parser Editor');
    await expect(tabs).toHaveCount(i);
  }
  const choose = async (item: string) => {
    await tabs.first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: item, exact: true }).click();
  };
  await choose('Close');
  await expect(tabs).toHaveCount(2);
  await choose('Close All But This');
  await expect(tabs).toHaveCount(1);

  // Nothing to lose: no question. With changes: the answer counts.
  await page.getByRole('textbox', { name: 'Parsing definition' }).click();
  await page.keyboard.type('x');
  await expect(page.getByRole('tab', { name: 'Parser Editor *' })).toBeVisible();
  const quitAnswering = (response: number) =>
    app.evaluate(
      ({ app: electronApp, dialog }, answer) =>
        new Promise<string>((resolve) => {
          dialog.showMessageBox = ((_window: unknown, options: Electron.MessageBoxOptions) => {
            resolve(`${options.message} ${options.detail ?? ''}`);
            return Promise.resolve({ response: answer, checkboxChecked: false });
          }) as typeof dialog.showMessageBox;
          electronApp.quit();
        }),
      response,
    );
  expect(await quitAnswering(1)).toMatch(/You are exiting the application. Are you sure\?.*parser editor are not saved/u);
  await expect(tabs).toHaveCount(1); // still here
  await choose('Close All');
  await page.getByRole('button', { name: 'Close anyway' }).click();
  await expect(tabs).toHaveCount(0);

  const [log] = readdirSync(join(userData, 'logs'));
  expect(readFileSync(join(userData, 'logs', log ?? ''), 'utf8')).toMatch(/^\d{4}-\d\d-\d\d [\d:.]{12}::[^:]+::INFO::MQ Explorer Plus 2 /u);
});

test('starts with a local connection when this computer has a queue manager (CON-003)', async () => {
  test.skip(process.platform === 'win32', 'The stand-in for dspmq is a shell script');
  await expect(page.getByLabel('Remote', { exact: true })).toBeChecked();
  await app.close();
  const mq = join(userData, 'mq');
  for (const folder of ['bin', 'lib64']) mkdirSync(join(mq, folder), { recursive: true });
  for (const file of ['bin/strmqm', `lib64/libmqm_r.${process.platform === 'darwin' ? 'dylib' : 'so'}`]) writeFileSync(join(mq, file), '');
  writeFileSync(join(mq, 'bin/dspmq'), "#!/bin/sh\necho 'QMNAME(QM.OTHER)  STATUS(Running) DEFAULT(no)'\necho 'QMNAME(QM.HERE)  STATUS(Running) DEFAULT(yes)'\n");
  chmodSync(join(mq, 'bin/dspmq'), 0o755);
  await start({ MQ_INSTALLATION_PATH: mq });
  const name = page.getByLabel(/^Queue manager/u).and(page.locator('input:not([type=radio])'));
  await expect(page.getByLabel('Local', { exact: true })).toBeChecked();
  await expect(name).toHaveValue('QM.HERE');
  await page.screenshot({ path: 'test-results/local.png' });
  // The proposed name does not go along to a remote connection, a typed one does.
  await page.getByLabel('Remote', { exact: true }).check();
  await expect(name).toHaveValue('');
  await page.getByLabel('Local', { exact: true }).check();
  await expect(name).toHaveValue('QM.HERE');
  await name.fill('QM.TYPED');
  await page.getByLabel('Remote', { exact: true }).check();
  await expect(name).toHaveValue('QM.TYPED');
});

test('checks the TLS and advanced options (CON-050 to CON-052)', async () => {
  const open = page.locator('form').getByRole('button', { name: 'Open' });
  // Without an MQ client the form cannot open anything, whatever is filled in.
  const hasClient = (await page.evaluate(() => window.mqx.getStatus())).remoteClient !== null;
  const wrong = page.locator('.connect [aria-invalid="true"]');
  // A choice that cannot be made is grey, with its text.
  const choices = await page.locator('.connect label:has(input[type="radio"])').evaluateAll((labels) =>
    labels.map((label) => ({ disabled: label.querySelector('input')?.disabled, grey: getComputedStyle(label).color !== getComputedStyle(document.body).color })),
  );
  expect(choices.length).toBeGreaterThanOrEqual(4);
  for (const { disabled, grey } of choices) expect(grey).toBe(disabled);
  if (hasClient) await expect(open).toBeEnabled();
  else await expect(open).toBeDisabled();
  /** Open tells what is missing, in the first field to fill in, instead of being disabled (UI-040). */
  const expectMissing = async (field: string, text: string, count = 1) => {
    await expect(wrong).toHaveCount(0);
    if (!hasClient) return;
    await open.click();
    await expect(wrong).toHaveCount(count);
    await expect(page.locator('.connect')).toContainText(text);
    await expect(page.getByLabel(field, { exact: true })).toBeFocused();
  };
  await page.getByLabel('Channel').fill('');
  await page.getByLabel('Static queue list').check();
  await expectMissing('Queue manager', 'Enter the name of the queue manager', 4);
  if (hasClient) await expect(page.locator('.connect')).toContainText('Enter at least one queue name');
  await page.screenshot({ path: 'test-results/connect-missing.png', fullPage: true });
  await page.getByLabel('By name prefix').check();
  await page.getByLabel('Channel').fill('C');
  await page.getByLabel('Queue manager', { exact: true }).fill('QM1');
  await page.getByLabel('Host').fill('127.0.0.1');
  await page.getByLabel('Port').fill('70000');
  await expect(page.locator('.connect')).toContainText('Enter a port from 1 to 65535'); // wrong, so at once
  await expect(wrong).toHaveCount(1);
  await page.getByLabel('Port').fill('1');
  await page.getByText('TLS and advanced options').click();
  await page.getByLabel('Use TLS').check();
  await page.getByText('TLS and advanced options').click(); // closed: Open shows it again
  await expectMissing('Key repository', 'Choose the key repository');
  if (!hasClient) await page.getByText('TLS and advanced options').click();
  await page.screenshot({ path: 'test-results/advanced-missing.png', fullPage: true });
  await answerFileDialogs('/keys/client.kdb');
  await page.getByRole('button', { name: 'Browse for Key repository' }).click();
  await expect(page.getByLabel('Key repository', { exact: true })).toHaveValue('/keys/client.kdb');
  await page.getByLabel('Use a security exit').check();
  await expectMissing('Exit', 'Enter the security exit');
  await page.getByLabel('Exit', { exact: true }).fill('amqrspin(SCY_NTLM)');
  await expect(wrong).toHaveCount(0);
  await page.screenshot({ path: 'test-results/advanced.png', fullPage: true });
  // A CCDT replaces the address, and has the exits.
  await page.getByLabel('Connect with a CCDT').check();
  await expect(page.getByLabel('Host')).toHaveCount(0);
  await expect(page.getByLabel('Use a security exit')).toHaveCount(0);
  await expectMissing('CCDT file or URL', 'Choose a CCDT file, or enter its URL');
});

test('loads only exit libraries and CCDTs that the user chose, whatever the page sends (ARC-014)', async () => {
  const connect = (address: { host: string; port: number; channel: string; securityExit: { name: string } } | { ccdtUrl: string }) =>
    page.evaluate(async (extra) => {
      const params = { kind: 'remote' as const, queueManager: 'QM1', ...extra };
      const result = await window.mqx.openQueueManager({ params, filter: { kind: 'prefix', prefix: '' }, target: 'queueManager' });
      return result.ok ? 'opened' : result.error.message;
    }, address);
  expect(await connect({ host: '127.0.0.1', port: 1, channel: 'C', securityExit: { name: '/tmp/evil.so(Start)' } })).toContain('Choose the security exit library');
  // A CCDT can name exits as well, so one that was typed must be confirmed.
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = () => Promise.resolve({ response: 1, checkboxChecked: false });
  });
  expect(await connect({ ccdtUrl: 'https://evil.example/ccdt.json' })).toContain('The CCDT was not accepted');
});

test('offers the settings of version 1 once (SET-020, CON-079)', async () => {
  await app.close();
  const folder = join(userData, 'MQ Explorer Plus');
  mkdirSync(folder);
  writeFileSync(
    join(folder, 'MQExplorerPlus.settings'),
    '<mqexplorerplus><messages putPriority="12"/><connection port="1500"><recentList><remoteManager manager="QMV1" host="old" port="1414" channel="C" userid="RACF1" filter=""/></recentList></connection></mqexplorerplus>',
  );
  await start();
  await page.screenshot({ path: 'test-results/v1-offer.png' });
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  const message = page.getByRole('status').filter({ hasText: 'were imported' });
  await expect(message).toContainText('with 1 recent connection.');
  await expect(message).toContainText('for z/OS');
  await message.getByRole('button', { name: '1 not imported' }).click();
  await expect(message).toContainText('Put priority: 12');
  await page.screenshot({ path: 'test-results/v1-imported.png' });
  await expect(page.getByRole('button', { name: /QMV1/u })).toBeVisible();
  await expect(page.getByLabel('Port')).toHaveValue('1500');
  await app.close();
  await start();
  await expect(page.getByRole('button', { name: /QMV1/u })).toBeVisible();
  await expect(page.getByText('MQ Explorer Plus 1 was used')).toHaveCount(0);
});

test('connects with TLS and remembers the passwords (CON-034, CON-050, CON-055)', async () => {
  const keys = process.env['MQX_E2E_TLS_DIR'];
  test.skip(!host || !keys, 'needs a queue manager with TLS channels');
  if (!host || !keys) return;
  const fill = async () => {
    await page.getByLabel('Queue manager', { exact: true }).fill('QM1');
    await page.getByLabel('Host').fill(host);
    await page.getByLabel('Channel').fill('MQX.TLS');
    await page.getByLabel('User ID').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill(adminPassword);
  };
  const open = page.locator('form').getByRole('button', { name: 'Open' });
  await fill();
  await open.click();
  // Without TLS the channel refuses, and the form says what to do.
  await expect(page.getByText('This channel wants TLS')).toBeVisible({ timeout: 30_000 });
  await page.getByText('TLS and advanced options', { exact: false }).first().click();
  await page.getByLabel('Use TLS').check();
  await page.getByLabel('Key repository', { exact: true }).fill(join(keys, 'client.p12'));
  await page.getByLabel('Key repository password').fill('mqx-test');
  const state = await page.evaluate(() => window.mqx.getSettings());
  const canSave = state.cannotSavePasswords === undefined;
  if (canSave) await page.getByLabel('Remember password').check();
  else await expect(page.getByLabel('Remember password')).toBeDisabled();
  const formCursors = await watchBusyCursor('.connect');
  await open.click();
  await expect(page.getByRole('tab', { name: 'QM1' })).toBeVisible({ timeout: 30_000 });
  expect(await formCursors()).toEqual(['wait wait']); // UI-031
  await expect(page.getByText('DEV.QUEUE.1')).toBeVisible({ timeout: 30_000 });

  // Nothing readable on disk, and nothing for the page.
  const files = ['settings.json', ...(canSave ? ['secrets.bin'] : [])].map((f) => readFileSync(join(userData, f), 'utf8')).join();
  expect(files).not.toContain(adminPassword);
  expect(files).not.toContain('mqx-test');
  expect(JSON.stringify(await page.evaluate(() => window.mqx.getSettings()))).not.toContain(adminPassword);

  await app.close();
  await start();
  const recent = page.getByRole('button', { name: /QM1.*TLS/u });
  await expect(recent).toBeVisible();
  await recent.click();
  if (!canSave) {
    await expect(page.getByLabel('Password', { exact: true })).toBeFocused();
    return;
  }
  // Filled in, with the saved passwords, which the page does not get. Nothing connects before Enter or Open.
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('placeholder', 'Saved');
  await expect(page.getByLabel('Remember password')).toBeChecked();
  await expect(page.locator('form').getByRole('button', { name: 'Open' })).toBeFocused();
  await expect(page.getByLabel('Queue manager', { exact: true })).toBeInViewport();
  await page.screenshot({ path: 'test-results/recent-filled.png' });
  await expect(page.getByRole('tab', { name: 'QM1' })).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: 'QM1' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('tab', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Clear history' }).click();
  await expect.poll(() => readFileSync(join(userData, 'secrets.bin'), 'utf8')).toBe('{"version":1,"entries":{}}');
});

test('edits, tries, saves and loads a parser definition (spec 07 §4)', async () => {
  await menu('Tools', 'Parser Editor');
  const document = page.locator('section.parser-editor:visible');
  const editor = document.getByRole('textbox', { name: 'Parsing definition' });
  const result = document.getByRole('treegrid', { name: 'Parsing result' });
  const sample = document.getByLabel('Message sample');
  const problems = document.getByRole('list', { name: 'Problems in the definition' });

  // The sample definition is there, and the result follows by itself.
  await sample.fill('Hello parser world');
  await expect(result.getByRole('row').nth(1)).toContainText('Hello parser wo');
  await expect(document.getByRole('group', { name: 'Unparsed data' })).toContainText('rld');

  // Errors are listed and lead to their place; the definition cannot be saved.
  await editor.fill('<parser>\n<message>\n<field label="a" size="3"/>\n</message>\n</parser>');
  await expect(problems.getByRole('listitem')).toHaveCount(2);
  await expect(document.locator('.cm-lintRange-error').first()).toBeVisible();
  await page.screenshot({ path: 'test-results/parser-editor-errors.png' });
  await document.getByRole('button', { name: 'Save…' }).click();
  await expect(document.getByRole('alert')).toContainText('correct the errors first');
  await problems.getByRole('button', { name: /has no attribute 'size'/u }).click();
  await page.keyboard.type('length="5"');
  await expect(problems).toHaveCount(0);
  await expect(document.getByRole('alert')).toHaveCount(0);

  // Completion knows what is allowed at the place of the cursor.
  await editor.fill('<parser><message>');
  await editor.press('ControlOrMeta+End');
  await page.keyboard.type('<');
  const completion = page.locator('.cm-tooltip-autocomplete');
  await expect(completion).toContainText('partRef');
  await expect(completion).not.toContainText('else');
  await page.keyboard.press('Escape');

  await editor.fill(
    '<parser><!-- order --><parts><part id="address"><field label="Street" length="9"/><field label="Zip" length="4"/></part></parts><message>' +
      '<const label="Type" value="ORD"/><field label="Count" length="1" id="N"/><loop label="Lines" from="1" to="{N}"><field label="Item" length="5"/></loop>' +
      '<field label="Kind" length="1" id="K"/><switch label="Details" on="{K}"><case label="Person" when="P"><partRef label="Home" partId="address"/></case>' +
      '<else label="Other"><field label="Raw" length="3"/></else></switch></message></parser>',
  );
  await sample.fill('ORD2ChairTableP1\tMain st1000');
  await expect(result.getByRole('row', { name: /Zip/u })).toContainText('1000');
  await expect(result.getByRole('row', { name: /Street/u })).toContainText('1␉Main st');
  await page.screenshot({ path: 'test-results/parser-editor.png' });
  await result.getByRole('button', { name: 'Close Lines' }).click();
  await expect(result.getByRole('row', { name: /Item/u })).toHaveCount(0);

  // Saving: the tab shows the name and whether there are changes.
  const file = join(userData, 'order.mpd');
  await answerFileDialogs(file);
  await expect(page.getByRole('tab', { name: 'Parser Editor *' })).toBeVisible();
  await document.getByRole('button', { name: 'Save…' }).click();
  await expect(page.getByRole('tab', { name: 'order.mpd', exact: true })).toBeVisible();
  const saved = readFileSync(file, 'utf8');
  expect(saved.split('\n').slice(0, 5)).toEqual(['<parser>', '   <!-- order -->', '   <parts>', '      <part id="address">', '         <field label="Street" length="9" />']);

  // Closing asks first when something would be lost.
  await editor.press('ControlOrMeta+End');
  await page.keyboard.type(' ');
  await page.getByRole('button', { name: 'Close order.mpd' }).click();
  await page.getByRole('button', { name: 'Keep open' }).click();
  await expect(document).toBeVisible();
  await page.getByRole('button', { name: 'Close order.mpd' }).click();
  await page.getByRole('button', { name: 'Close anyway' }).click();
  await expect(document).toHaveCount(0);

  await menu('Tools', 'Parser Editor');
  await document.getByRole('button', { name: 'Load…' }).click();
  await expect(page.getByRole('tab', { name: 'order.mpd', exact: true })).toBeVisible();
  await expect(editor).toContainText('address');
  await page.getByRole('button', { name: 'Close order.mpd' }).click(); // no changes: no question
  await expect(document).toHaveCount(0);
});

/** Sends a signal to every MQ worker. Electron reports the serviceName option of a utilityProcess as the metric's `name`. */
const signalWorkers = (signal: NodeJS.Signals): Promise<number> =>
  app.evaluate(async ({ app: electronApp }, sent) => {
    // Playwright can run this in the middle of the timer of slowWorkers, which would then still stop the workers.
    await new Promise((resolve) => setTimeout(resolve));
    const { slowed } = globalThis as { slowed?: NodeJS.Timeout };
    clearInterval(slowed);
    const workers = electronApp.getAppMetrics().filter((m) => m.type === 'Utility' && m.name?.startsWith('MQ worker'));
    for (const m of workers) process.kill(m.pid, sent);
    return workers.length;
  }, signal);

/** Lets the MQ workers run a small part of the time, until the next signal: a fast queue manager is done before a test can look. */
const slowWorkers = () =>
  app.evaluate(({ app: electronApp }) => {
    const pids = electronApp.getAppMetrics().flatMap((m) => (m.type === 'Utility' && m.name?.startsWith('MQ worker') ? [m.pid] : []));
    const slowed = setInterval(() => {
      for (const pid of pids) process.kill(pid, 'SIGCONT');
      const until = performance.now() + 5;
      while (performance.now() < until); // no timer: a signal sent meanwhile must have the last word
      for (const pid of pids) process.kill(pid, 'SIGSTOP');
    }, 50);
    Object.assign(globalThis, { slowed });
  });

test.describe('against the developer queue manager', () => {
  test.skip(!host, 'MQX_E2E_HOST not set');

  async function connect(password: string) {
    await page.getByLabel('Queue manager', { exact: true }).fill('QM1');
    await page.getByLabel('Host').fill(host ?? '');
    await page.getByLabel('Channel').fill('DEV.ADMIN.SVRCONN');
    await page.getByLabel('User ID (optional)').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Open' }).click();
  }

  test('connects through an MQ worker and lists objects', async () => {
    await connect(adminPassword);
    await expect(page.getByRole('region', { name: 'QM1' })).toBeVisible();
    const footer = page.locator('.qm .list-status').locator('visible=true');
    await expect(footer).toContainText('CCSID: 1208');
    await expect(footer.getByTitle('Command queue', { exact: true })).toHaveText('SYSTEM.ADMIN.COMMAND.QUEUE');
    await expect(footer.getByTitle('Connection', { exact: true })).toHaveText(`QM1 (admin@${host}:1414/DEV.ADMIN.SVRCONN)`);
    await expect(page.getByText('DEV.QUEUE.1', { exact: true })).toBeVisible();
    await expect(page.getByText(`QM1 (admin@${host}:1414/DEV.ADMIN.SVRCONN)`)).toBeVisible();
    await page.getByRole('tab', { name: 'Channels' }).click();
    await expect(page.getByText('DEV.APP.SVRCONN', { exact: true })).toBeVisible();
    // The footers of all three lists fit in a small window (UI-030).
    for (const name of ['Queues', 'Channels', 'Listeners']) {
      await page.getByRole('tab', { name }).click();
      const overflow = await footer.evaluate((bar) => {
        bar.style.width = '800px';
        const tooWide = bar.scrollWidth - bar.clientWidth;
        bar.style.width = '';
        return tooWide;
      });
      expect(overflow, name).toBe(0);
    }
    await page.getByRole('tab', { name: 'Listeners' }).click();
    await page.getByLabel('System objects').locator('visible=true').check(); // the container has only SYSTEM.* listeners
    await expect(page.getByText('SYSTEM.DEFAULT.LISTENER.TCP', { exact: true })).toBeVisible();
    await page.screenshot({ path: 'test-results/connected.png' });
    // UI-030: in a narrow window the command queue is cut off first, and nothing leaves the bar.
    // The widths come from the texts, which depend on the fonts and the queue manager.
    const widths = await footer.evaluate((bar) => {
      // Not max-content: that counts the sections as small as they can get.
      bar.style.width = '3000px';
      const rest = bar.querySelector<HTMLElement>('.rest');
      if (!rest) throw new Error('No connection');
      rest.style.flexGrow = '0';
      const all = Math.ceil(rest.getBoundingClientRect().right - bar.getBoundingClientRect().left + parseFloat(getComputedStyle(bar).paddingRight));
      rest.style.flexGrow = '';
      const queue = bar.querySelector<HTMLElement>('.command-queue')?.offsetWidth ?? 0;
      bar.style.width = '';
      return { queueCut: `${all - 50}px`, bothCut: `${all - queue}px` };
    });
    const narrow = await footer.evaluate((bar, w) => {
      bar.style.width = w;
      const cut = (name: string) => {
        const el = bar.querySelector(name);
        return !!el && el.scrollWidth > el.clientWidth;
      };
      const result = { queue: cut('.command-queue'), connection: cut('.connection'), overflow: bar.scrollWidth > bar.clientWidth };
      bar.style.width = '';
      return result;
    }, widths.queueCut);
    expect(narrow).toEqual({ queue: true, connection: false, overflow: false });
    // A tooltip has the full text only when it is cut off.
    const queue = footer.locator('.command-queue');
    const connection = footer.locator('.connection');
    const width = (w: string) => footer.evaluate((bar, value) => void (bar.style.width = value), w);
    await width(widths.bothCut);
    await queue.hover();
    await expect(queue).toHaveAttribute('title', 'Command queue: SYSTEM.ADMIN.COMMAND.QUEUE');
    await connection.hover();
    await expect(connection).toHaveAttribute('title', `Connection: QM1 (admin@${host}:1414/DEV.ADMIN.SVRCONN)`);
    await width('');
    await queue.hover();
    await expect(queue).toHaveAttribute('title', 'Command queue');
    await connection.hover();
    await expect(connection).toHaveAttribute('title', 'Connection');
    // The progress line lies over the list: nothing moves for it, in the footer or in the list.
    const moved = await footer.evaluate(async (bar) => {
      const tab = bar.closest('.object-tab');
      if (!tab) throw new Error('No list');
      const frame = () => new Promise(requestAnimationFrame);
      const place = (e: Element) => Object.values(e.getBoundingClientRect().toJSON() as Record<string, number>).join();
      const look = () => [...tab.querySelectorAll('.list-status *, .grid-row, .toolbar > *')].map(place).join(' ');
      while (tab.querySelector('progress')) await frame();
      const seen = new Set([look()]);
      [...tab.querySelectorAll('button')].find((b) => b.textContent === 'Reload')?.click();
      while (!tab.querySelector('progress')) await frame();
      const line = tab.querySelector('progress')?.getBoundingClientRect();
      const header = tab.querySelector('.grid-header')?.getBoundingClientRect();
      const grid = tab.querySelector('.grid');
      while (tab.querySelector('progress')) {
        seen.add(look());
        await frame();
      }
      return { places: seen.size, wide: line?.width === grid?.clientWidth, onBorder: !!line && !!header && line.top < header.bottom && line.bottom >= header.bottom };
    });
    expect(moved).toEqual({ places: 1, wide: true, onBorder: true });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.screenshot({ path: 'test-results/connected-light.png' });
    await page.emulateMedia({ colorScheme: null });
  });

  test('shows details, filters, sorts and refreshes the queue list (spec 04 §1-2)', async () => {
    await connect(adminPassword);
    const grid = page.getByRole('table', { name: 'Queues' });
    const row = (name: string) => grid.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });
    await expect(row('DEV.QUEUE.1')).toContainText('Local');
    await expect(row('DEV.QUEUE.1')).toContainText('5000');
    await expect(page.getByRole('status').locator('visible=true')).toHaveAttribute('aria-busy', 'false');

    // EXP-007: system objects only on request.
    await expect(grid.getByText(/^SYSTEM\./u)).toHaveCount(0);
    // The filters stay on one line, and the name does not take all the room.
    const inPanel = page.getByRole('group', { name: 'Filters' }).locator('.filter');
    const boxes = await inPanel.evaluateAll((els) => els.map((el) => ({ bottom: Math.round(el.getBoundingClientRect().bottom), width: el.getBoundingClientRect().width })));
    expect(boxes).toHaveLength(6);
    expect(new Set(boxes.map((b) => b.bottom)).size).toBe(1);
    expect(boxes[0]?.width).toBeLessThanOrEqual(260);
    await page.getByLabel('System objects').check();
    await page.getByLabel('Name contains').fill('system.default');
    await expect(row('SYSTEM.DEFAULT.ALIAS.QUEUE')).toContainText('Alias');
    await page.getByLabel('Type', { exact: true }).selectOption('remote');
    await expect(grid.getByRole('row')).toHaveCount(2); // header and SYSTEM.DEFAULT.REMOTE.QUEUE
    await page.getByLabel('Type', { exact: true }).selectOption('any');
    await page.getByRole('group', { name: 'Filters' }).getByRole('button', { name: 'Reset filters' }).click();
    await expect(page.getByLabel('Name contains')).toHaveValue('');
    await page.getByRole('button', { name: 'Depth', exact: true }).click();
    await page.getByRole('button', { name: /^Depth/u }).click();
    await expect(grid.getByRole('columnheader', { name: /^Depth/u })).toHaveAttribute('aria-sort', 'descending');
    await page.screenshot({ path: 'test-results/queues.png' });

    // The tab keeps its filters while another one shows; the keys refresh or reload the visible tab.
    await page.getByLabel('Name contains').fill('DEV.QUEUE.1');
    await page.getByRole('tab', { name: 'Channels' }).click();
    await expect(page.getByRole('table', { name: 'Channels' }).getByRole('row').filter({ hasText: 'DEV.ADMIN.SVRCONN' })).toContainText(/Running.*\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/u);
    await page.screenshot({ path: 'test-results/channels.png' });
    await page.getByRole('tab', { name: 'Queues' }).click();
    await expect(grid.getByRole('row')).toHaveCount(2);
    const updated = page.locator('.list-status .updated').locator('visible=true');
    const mac = process.platform === 'darwin';
    for (const keys of ['F5', mac ? 'Meta+r' : 'F5', mac ? 'Alt+Meta+r' : 'Control+F5']) {
      const before = await updated.textContent();
      // The time counts in seconds: press again when the first one fell in the same second.
      await expect(async () => {
        await page.keyboard.press(keys);
        await expect(updated).not.toHaveText(before ?? '', { timeout: 500 });
      }).toPass({ timeout: 10_000 });
    }
    await expect(row('DEV.QUEUE.1')).toBeVisible();
    await page.screenshot({ path: 'test-results/read-again.png' });

    // UI-030: quick work shows for at least half a second. Nothing else can be done until it ends, and then all is as before.
    const reloadShown = await page.evaluate(async () => {
      const tab = [...document.querySelectorAll('.object-tab')].find((t) => t.checkVisibility());
      const button = [...(tab?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Reload');
      if (!tab || !button) throw new Error('No list');
      const { left, top } = button.getBoundingClientRect();
      // What the mouse meets over the list, and over the button.
      const cursors = () => [tab, document.elementFromPoint(left + 5, top + 5) ?? tab].map((e) => getComputedStyle(e).cursor).join(' ');
      const frame = () => new Promise(requestAnimationFrame);
      while (tab.querySelector('progress')) await frame();
      const idle = cursors();
      const start = performance.now();
      button.click();
      while (!tab.querySelector('progress')) await frame();
      const busy = new Set<string>();
      while (tab.querySelector('progress')) {
        busy.add(cursors());
        await frame();
      }
      return { idle, busy: [...busy], ms: performance.now() - start, after: cursors() };
    });
    expect(reloadShown).toMatchObject({ idle: 'auto pointer', busy: ['wait wait', 'auto pointer'], after: 'auto pointer' });
    expect(reloadShown.ms).toBeGreaterThanOrEqual(480);

    // Reading the list can be cancelled. Meanwhile the other object types can be used.
    const reload = page.getByRole('button', { name: 'Reload' });
    await reload.focus();
    await signalWorkers('SIGSTOP');
    await page.keyboard.press('Enter');
    const popup = page.locator('.progress-popup');
    await expect(popup).toContainText('Reading the list…');
    await expect(popup).toBeFocused();
    await page.screenshot({ path: 'test-results/reading-list.png' });
    await page.getByRole('tab', { name: 'Listeners' }).click();
    await expect(popup.locator('visible=true')).toContainText('Reading the list…'); // its own, which waits for the first
    await page.getByRole('tab', { name: 'Queues' }).click();
    await popup.locator('visible=true').getByRole('button', { name: 'Cancel' }).click();
    await expect(popup.locator('visible=true')).toHaveCount(0);
    await signalWorkers('SIGCONT');
    await expect(page.locator('.list-status').locator('visible=true')).toContainText('Cancelled');
    await expect(page.locator('[inert]')).toHaveCount(0);
    await page.getByRole('tab', { name: 'Listeners' }).click();
    await page.getByLabel('System objects').locator('visible=true').check();
    await expect(page.getByText('SYSTEM.DEFAULT.LISTENER.TCP', { exact: true })).toBeVisible();
    await page.getByRole('tab', { name: 'Queues' }).click();
    // After the work the focus is back where it was.
    const beforeKey = await updated.textContent();
    await expect(async () => {
      await reload.focus();
      await page.keyboard.press('Enter');
      await expect(updated).not.toHaveText(beforeKey ?? '', { timeout: 500 });
    }).toPass({ timeout: 10_000 });
    await expect(reload).toBeFocused();

    // The View menu does the same (UI-024). Reload finds a new queue, Refresh does not look for one.
    const queue = `MQX.E2E.NEW.${Date.now()}`;
    await expect.poll(readAgainItems).toEqual([true, true]);
    await page.getByLabel('Name contains').locator('visible=true').fill(queue);
    mqsc(`DEFINE QLOCAL(${queue})`);
    try {
      const before = await updated.textContent();
      await expect(async () => {
        await menu('View', 'Refresh');
        await expect(updated).not.toHaveText(before ?? '', { timeout: 500 });
      }).toPass({ timeout: 10_000 });
      await expect(row(queue)).toHaveCount(0);
      await menu('View', 'Reload');
      await expect(row(queue)).toContainText('Local');
    } finally {
      mqsc(`DELETE QLOCAL(${queue})`);
    }
    await page.getByLabel('Name contains').locator('visible=true').fill('DEV.QUEUE.1');
    await row('DEV.QUEUE.1').dblclick();
    await expect.poll(readAgainItems).toEqual([true, false]);
    await page.getByRole('tab', { name: 'Start', exact: true }).click();
    await expect.poll(readAgainItems).toEqual([false, false]);
  });

  test('remembers the connection, selects rows and refreshes by itself (CON-030, EXP-004, EXP-010)', async () => {
    await page.evaluate(() => window.mqx.getSettings().then(({ settings }) => window.mqx.saveSettings({ ...settings, autoRefreshInterval: 2 })));
    await connect(adminPassword);
    const status = page.getByRole('status');
    await page.getByLabel('Name contains').fill('DEV.QUEUE.');
    await expect(status.locator('.count')).toContainText('0 of 3 selected');
    await page.getByLabel('Select DEV.QUEUE.1').check();
    await expect(status.locator('.count')).toContainText(/\b1 of \d+ selected/u);
    await page.getByRole('button', { name: 'Invert' }).click();
    await expect(status.locator('.count')).toContainText(/\b2 of \d+ selected/u);
    await expect(page.getByLabel('Select DEV.QUEUE.1')).not.toBeChecked();
    await page.getByRole('button', { name: 'None', exact: true }).click();
    await expect(status.locator('.count')).toContainText('0 of 3 selected');
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await expect(page.getByRole('button', { name: 'All', exact: true })).toBeDisabled();
    await page.screenshot({ path: 'test-results/selection.png' });
    await page.getByLabel('Select all shown').uncheck();
    await page.getByLabel('Select all shown').check();
    await expect(status.locator('.count')).toContainText(/\b3 of \d+ selected/u);
    // Rows hidden by a filter do not count as selected.
    await page.getByLabel('Name contains').fill('DEV.QUEUE.2');
    await expect(status.locator('.count')).toContainText(/\b1 of \d+ selected/u);

    // The timer refreshes, and waits while a dialog is open (EXP-011).
    const updated = () => status.getByText(/^Last update/u).textContent();
    await page.getByLabel('Auto refresh').check();
    await expect(status).toContainText('Auto refresh in');
    await expect(page.locator('.grid-line').locator('visible=true')).toHaveCount(0); // of the read before
    const before = await updated();
    // UI-030: the line shows, but the cursor does not change every few seconds.
    const automatic = page.evaluate(async () => {
      const frame = () => new Promise(requestAnimationFrame);
      const bar = () => [...document.querySelectorAll('.grid-line progress')].find((p) => p.checkVisibility());
      while (!bar()) await frame();
      return getComputedStyle(bar()?.closest('.object-tab') ?? document.body).cursor;
    });
    await expect.poll(updated, { timeout: 10_000 }).not.toBe(before);
    expect(await automatic).toBe('auto');
    await expect(status).toContainText('Auto refresh in');
    await page.screenshot({ path: 'test-results/auto-refresh.png' });
    await openSettings();
    await expect(status).not.toContainText('Auto refresh in');
    await page.keyboard.press('Escape');
    await expect(status).toContainText('Auto refresh in');

    await page.getByRole('tab', { name: 'Start', exact: true }).click();
    await expect(page.getByRole('button', { name: /^QM1/u })).toContainText(`admin@${host}:1414/DEV.ADMIN.SVRCONN`);
    await page.screenshot({ path: 'test-results/recent.png' });
    expect(readFileSync(join(userData, 'settings.json'), 'utf8')).not.toContain(adminPassword);
  });

  test('remembers the password when that is chosen for a queue of an open queue manager (CON-034)', async () => {
    const saved = await page.evaluate(
      async ([mqHost, password]) => {
        const params = { kind: 'remote' as const, queueManager: 'QM1', host: mqHost, port: 1414, channel: 'DEV.ADMIN.SVRCONN', userId: 'admin', password };
        const filter = { kind: 'prefix' as const, prefix: '' };
        const counts: number[] = [];
        for (const [target, remember] of [['queueManager', false], ['queue', true], ['queue', false]] as const) {
          const opened = await window.mqx.openQueueManager({ params, filter, target, remember });
          if (!opened.ok) throw new Error(opened.error.message);
          if (target === 'queue') await window.mqx.rememberQueue(opened.value.connectionId, 'DEV.QUEUE.1');
          counts.push((await window.mqx.getSettings()).savedPasswords.length);
        }
        return { counts, cannotSave: (await window.mqx.getSettings()).cannotSavePasswords !== undefined };
      },
      [host ?? '', adminPassword] as const,
    );
    // Two, because the entry for the queue manager has the same password.
    expect(saved.counts).toEqual(saved.cannotSave ? [0, 0, 0] : [0, 2, 0]);
  });

  test('says when the hex view does not show all of a message (MSG-031)', async () => {
    const marker = randomUUID();
    putMessages('DEV.QUEUE.1', [{ text: marker }]);
    await connect(adminPassword);
    await page.getByRole('table', { name: 'Queues' }).getByText('DEV.QUEUE.1', { exact: true }).dblclick();
    const list = page.locator('section.messages');
    // The queue manager does not take messages this long, so this answers instead of the worker.
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('messages.read');
      ipcMain.handle('messages.read', () => ({ ok: true, value: { data: new Uint8Array(20_000_000), length: 20_000_000 } }));
    });
    await list.getByRole('table', { name: 'Messages' }).getByText(marker).click();
    const details = list.locator('section.details');
    await details.getByRole('tab', { name: 'Hex' }).click();
    await expect(details).toContainText(`only the first ${(16_000_000).toLocaleString()} of ${(20_000_000).toLocaleString()} bytes`);
    await expect(details.locator('.hex-row').first()).toContainText('00000000');
    await page.screenshot({ path: 'test-results/hex-long.png' });
  });

  test('browses, searches and shows messages (spec 05 §3-4)', async () => {
    const marker = randomUUID();
    putMessages('DEV.QUEUE.1', [
      { text: `<order id="7"><!-- ${marker} --><item>Chair &amp; table</item></order>`, priority: 6 },
      { text: `{"marker":"${marker}","lines":[1,2,3],"ok":true,"id":12345678901234567890,"amount":10.00}` },
      { base64: Buffer.from([0xc8, 0x89, 0x40, ...Buffer.from(marker).map((b) => (b === 45 ? 0x60 : b <= 57 ? b - 48 + 0xf0 : b - 97 + 0x81))]).toString('base64'), ccsid: 500 },
    ]);
    await connect(adminPassword);
    await page.getByRole('table', { name: 'Queues' }).getByText('DEV.QUEUE.1', { exact: true }).dblclick();
    await expect(page.getByRole('tab', { name: 'DEV.QUEUE.1@QM1' })).toHaveAttribute('aria-selected', 'true');

    const list = page.locator('section.messages');
    const grid = list.getByRole('table', { name: 'Messages' });
    const status = list.locator('.list-status');
    await expect(status).toHaveAttribute('aria-busy', 'false');
    await list.getByLabel('Text', { exact: true }).fill(marker.toUpperCase());
    await list.getByLabel('Text', { exact: true }).press('Enter');
    await expect(status.locator('.count')).toContainText('of 3 selected'); // EBCDIC text is found as well
    await grid.getByText('<order', { exact: false }).click();

    const details = list.locator('section.details');
    await expect(details.locator('pre mark')).toHaveText(marker); // the search text is highlighted
    await details.getByRole('button', { name: 'Copy raw data' }).click();
    await expect(details.getByText('Copied')).toBeVisible();
    await page.screenshot({ path: 'test-results/messages.png' });
    await details.getByRole('tab', { name: 'XML' }).click();
    await expect(details.locator('.structure')).toContainText('<item>Chair & table</item>');
    await details.getByRole('tab', { name: 'JSON' }).click();
    await expect(details).toContainText('not valid JSON');
    await grid.getByText('{"marker"', { exact: false }).click();
    await expect(details.locator('.structure')).toContainText('id: 12345678901234567890');
    await expect(details.locator('.structure')).toContainText('amount: 10.00');

    // Bytes, also half of an EBCDIC message, and in the messages loaded (MSG-028).
    const count = status.locator('.count');
    await list.getByLabel('Search in').selectOption('Data (hex)');
    await list.getByLabel('Bytes', { exact: true }).fill('C8894');
    await expect(list.getByText('Enter hexadecimal digits in pairs')).toBeVisible();
    await list.getByLabel('Bytes', { exact: true }).fill('C8 89 40');
    await list.getByRole('button', { name: 'Search loaded' }).click();
    await expect(count).toContainText('of 1 selected (from 3)');
    await page.screenshot({ path: 'test-results/search-hex.png' });
    await list.getByLabel('Search in').selectOption('Message ID (hex)');
    await list.getByLabel('Bytes', { exact: true }).fill('FFFF FFFF FFFF');
    await list.getByRole('button', { name: 'Search from top' }).click();
    await expect(count).toContainText('of 0 selected');
    await list.getByRole('button', { name: 'Reset filters' }).click();
    await list.getByLabel('Text', { exact: true }).fill(marker);
    await list.getByLabel('Text', { exact: true }).press('Enter');
    await expect(count).toContainText('of 3 selected');

    // The columns are chosen for all lists, and kept (MSG-011).
    const headers = grid.getByRole('columnheader');
    await expect(headers.filter({ hasText: 'Encoding' })).toHaveCount(1);
    await list.getByRole('button', { name: 'Columns…' }).click();
    const choice = page.getByRole('dialog', { name: 'Columns' });
    await choice.getByLabel('Encoding').uncheck();
    for (const name of ['Persistent', 'Expiry (s)', 'User ID', 'Put application type']) await choice.getByLabel(name, { exact: true }).check();
    await page.screenshot({ path: 'test-results/columns.png' });
    await choice.getByRole('button', { name: 'OK' }).click();
    await expect(choice).toHaveCount(0);
    await expect(headers.filter({ hasText: 'Encoding' })).toHaveCount(0);
    await expect(grid.getByRole('row').nth(1)).toContainText(/No\d+(?:\.\d)?mqmMQAT_/u);
    expect(await page.evaluate(() => window.mqx.getSettings().then((st) => st.settings.messageColumns))).toContain('persistent');
    await grid.evaluate((el) => (el.scrollLeft = el.scrollWidth));
    await page.screenshot({ path: 'test-results/columns-shown.png' });
    await grid.evaluate((el) => (el.scrollLeft = 0));
    await list.getByRole('button', { name: 'Columns…' }).click();
    await choice.getByRole('button', { name: 'Default' }).click();
    await choice.getByRole('button', { name: 'OK' }).click();
    await expect(headers.filter({ hasText: 'Encoding' })).toHaveCount(1);
    await expect(headers.filter({ hasText: 'Persistent' })).toHaveCount(0);
    await grid.getByText('<order', { exact: false }).click();
    await details.getByRole('tab', { name: 'JSON' }).click();

    // The arrow keys move through the list; the viewer stays the same.
    await grid.press('ArrowDown');
    await expect(details.locator('.structure')).toContainText('lines: [3]');
    await page.screenshot({ path: 'test-results/messages-json.png' });
    await grid.press('ArrowDown');
    await details.getByRole('tab', { name: 'Hex' }).click();
    await expect(details.locator('.hex')).toContainText('C8 89 40');
    await expect(details.locator('.hex')).not.toContainText('Hi ');
    await list.getByLabel('Show bytes as').selectOption('ebcdic');
    await expect(details.locator('.hex')).toContainText('Hi ');
    await page.screenshot({ path: 'test-results/messages-hex.png' });

    // The limit counts messages read; Continue goes on (MSG-021, MSG-022).
    await list.getByLabel('Text', { exact: true }).fill('');
    await list.getByLabel('Limit').fill('1');
    await list.getByRole('button', { name: 'Search from top' }).click();
    await expect(status).toContainText('Stopped at the limit');
    await expect(status.locator('.count')).toContainText('of 1 selected');
    await list.getByRole('button', { name: 'Continue' }).click();
    await expect(status.locator('.count')).toContainText('of 2 selected');
    await list.getByLabel('Text', { exact: true }).fill('(');
    await expect(list.getByText('not a valid regular expression')).toBeVisible();

    // The message list keeps the connection when the queue manager tab closes.
    await page.getByRole('button', { name: 'Close QM1', exact: true }).click();
    await list.getByLabel('Text', { exact: true }).fill(marker);
    await list.getByLabel('Limit').fill('500');
    await page.keyboard.press('F5');
    await expect(status.locator('.count')).toContainText('of 3 selected');
  });

  test('parses the messages of a queue and remembers the definition (spec 07 §3)', async () => {
    const marker = randomUUID().slice(0, 8);
    const definition = join(userData, 'test.mpd');
    writeFileSync(definition, '<parser><message><field label="Marker" length="8"/><const label="Dash" value="-"/><field label="Rest" length="4"/></message></parser>');
    putMessages('DEV.QUEUE.1', [{ text: `${marker}-abcd` }, { text: `${marker}-abcdef` }, { text: `${marker}+abcd` }]);
    await connect(adminPassword);

    const list = page.locator('section.messages');
    const details = list.locator('section.details');
    const result = details.getByRole('treegrid', { name: 'Parsing result' });
    const openQueue = async () => {
      await page.getByRole('table', { name: 'Queues' }).getByText('DEV.QUEUE.1', { exact: true }).dblclick();
      await expect(list.locator('.list-status')).toHaveAttribute('aria-busy', 'false');
      await list.getByLabel('Text', { exact: true }).fill(marker);
      await list.getByLabel('Text', { exact: true }).press('Enter');
      await list.getByRole('table', { name: 'Messages' }).getByText(`${marker}-abcd`, { exact: true }).click();
      await details.getByRole('tab', { name: 'Parser' }).click();
    };
    await openQueue();
    await expect(details).toContainText('No parser definition is loaded');
    await answerFileDialogs(definition);
    await details.getByRole('button', { name: 'Load definition…' }).click();
    await expect(result.getByRole('row', { name: /Rest/u })).toContainText('abcd');
    await expect(details.getByRole('alert')).toHaveCount(0);

    // The next messages are parsed as they are highlighted.
    const grid = list.getByRole('table', { name: 'Messages' });
    await grid.press('ArrowDown');
    await expect(details.getByRole('group', { name: 'Unparsed data' })).toContainText('ef');
    await grid.press('ArrowDown');
    await expect(details.getByRole('alert')).toContainText("Invalid constant check: expected '-'");
    await page.screenshot({ path: 'test-results/messages-parser.png' });

    // The same queue starts with the same definition; a file that is gone is reported.
    await page.getByRole('button', { name: 'Close DEV.QUEUE.1@QM1' }).click();
    await openQueue();
    await expect(result.getByRole('row', { name: /Rest/u })).toContainText('abcd');
    writeFileSync(definition, '<parser><message><field label="All"/></message></parser>');
    await details.getByRole('button', { name: 'Reload' }).click();
    await expect(details).toContainText("<field> needs the attribute 'length'");
    rmSync(definition);
    await details.getByRole('button', { name: 'Reload' }).click();
    await expect(details).toContainText('test.mpd could not be read (ENOENT)');
  });

  test('puts, searches, exports, forwards and deletes messages (spec 05 §5, §7)', async () => {
    const marker = randomUUID();
    const textFile = join(userData, 'lines.txt');
    const csvFile = join(userData, 'out.csv');
    writeFileSync(textFile, `${marker} one\r\n\r\n${marker} "two" é\r\n`);
    // Native dialogs cannot be driven from a test: answer for them.
    await app.evaluate(
      ({ dialog }, [open, save]) => {
        dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [open ?? ''] });
        dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: save ?? '' });
      },
      [textFile, csvFile],
    );

    // Open one queue without the explorer: connect, then choose it from the list (CON-020, CON-022).
    await menu('File', 'Open Remote Queue…');
    await connect(adminPassword);
    const picker = page.getByRole('dialog', { name: 'Open queue on QM1' });
    await picker.getByLabel('Queue', { exact: true }).fill('dev.queue');
    await expect(picker.locator('datalist option')).toHaveCount(3);
    await picker.getByLabel('Queue', { exact: true }).fill('NO.SUCH');
    await picker.getByRole('button', { name: 'Open' }).click();
    await expect(picker.getByRole('alert')).toContainText('NO.SUCH does not exist');
    await page.screenshot({ path: 'test-results/open-queue.png' });
    await picker.getByLabel('Queue', { exact: true }).fill('DEV.QUEUE.1');
    await picker.getByRole('button', { name: 'Open' }).click();
    await expect(page.getByRole('tab', { name: 'DEV.QUEUE.1@QM1' })).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => page.evaluate(() => window.mqx.getSettings().then((s) => s.recentConnections[0]?.kind))).toBe('remoteQueue');

    const list = page.locator('section.messages');
    const grid = list.getByRole('table', { name: 'Messages' });
    const status = list.locator('.list-status');
    const search = async (text: string, button: string) => {
      await list.getByLabel('Text', { exact: true }).fill(text);
      await list.getByRole('button', { name: button }).click();
    };
    await expect(status).toHaveAttribute('aria-busy', 'false');
    await search(marker, 'Search from top');
    await expect(status.locator('.count')).toContainText('of 0 selected');

    // Put one message, refused first: the text does not fit in the code page.
    await list.getByRole('button', { name: 'Put…' }).click();
    const put = page.getByRole('dialog', { name: 'Put message to DEV.QUEUE.1' });
    await expect(put.getByLabel('Priority')).toHaveValue('5');
    await expect(put.getByLabel('CCSID')).toHaveValue('1208');
    await put.getByLabel('Content').fill(`${marker} 10 €\nsecond line`);
    await put.getByLabel('CCSID').fill('850');
    await put.getByRole('button', { name: 'Put', exact: true }).click();
    await expect(put.getByRole('alert')).toContainText('CCSID 850 has no character for €');
    await put.getByLabel('CCSID').fill('5348');
    await put.getByLabel('Set correlation ID').check();
    await put.getByRole('button', { name: 'Put', exact: true }).click();
    await expect(put.getByRole('status')).toContainText('1 message put @');
    await expect(put.getByLabel('Correlation ID', { exact: true })).toHaveValue(/^[0-9A-F]{48}$/u);
    await page.screenshot({ path: 'test-results/put.png' });

    // Then a file: one message per line, blank lines skipped.
    await put.getByLabel('From text file').check();
    await put.getByRole('button', { name: 'Choose file…' }).click();
    await expect(put).toContainText('lines.txt: 3 lines, 2 messages to put');
    await put.getByLabel('Close after put').check();
    await put.getByRole('button', { name: 'Put', exact: true }).click();
    await expect(put).toHaveCount(0);
    await expect(status.locator('.count')).toContainText('of 3 selected'); // the list refreshes by itself

    // Search in what is loaded, and back (MSG-023).
    await search(`${marker} ("two"|10)`, 'Search loaded');
    await expect(status.locator('.count')).toContainText('of 2 selected (from 3)');
    await page.screenshot({ path: 'test-results/search-loaded.png' });
    // UI-030: in a small window the sections shrink to their texts, and none is cut off.
    const footer = await status.evaluate((bar) => {
      const at = (width: string) => {
        bar.style.width = width;
        const sections = [...bar.querySelectorAll<HTMLElement>(':scope > :is(.updated, .count, .type, .depth, .uncommitted)')];
        const result = { need: bar.scrollWidth, overflow: bar.scrollWidth > bar.clientWidth, cut: sections.some((e) => e.scrollWidth > e.clientWidth), widths: sections.map((e) => e.offsetWidth) };
        bar.style.width = '';
        return result;
      };
      const { need } = at('1px');
      return { need, wide: at('1600px'), smallest: at(`${need + 1}px`) };
    });
    expect(footer.wide).toMatchObject({ overflow: false, cut: false });
    // With room, each has at least its usual width, so it does not move when a number grows.
    for (const [i, usual] of [145, 174, 114, 125, 165].entries()) expect(footer.wide.widths[i]).toBeGreaterThanOrEqual(usual);
    expect(footer.smallest).toMatchObject({ overflow: false, cut: false });
    const size = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getContentSize());
    const resize = (width = 0, height = 0) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]?.setContentSize(w, h), [width, height] as const);
    await resize(1008, 700);
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1008);
    // The progress line follows one frame later.
    await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('.content')].map((e) => e.scrollWidth - e.clientWidth))).toEqual([0]);
    await page.screenshot({ path: 'test-results/small-window.png' });
    await resize(...(size ?? []));
    await list.getByRole('button', { name: 'Show all loaded' }).click();
    await expect(status.locator('.count')).toContainText('of 3 selected');

    // Export without a selection takes the whole list.
    await list.getByRole('button', { name: 'Export…' }).click();
    const csv = page.getByRole('dialog', { name: 'CSV export' });
    await expect(csv).toContainText('all messages in the list will be exported (3)');
    const exportButton = csv.getByRole('button', { name: 'Export', exact: true });
    await exportButton.click(); // no file yet (UI-040)
    await expect(csv).toContainText('Choose the file to write');
    await csv.getByRole('button', { name: 'Choose file…' }).click();
    await expect(csv).toContainText('out.csv');
    expect(existsSync(csvFile)).toBe(false); // choosing writes nothing
    await csv.getByLabel('Include hex data').check();
    await page.screenshot({ path: 'test-results/export-ask.png' });
    // Escape does not close it while it works, however often it is pressed.
    await signalWorkers('SIGSTOP');
    await exportButton.click();
    await expect(exportButton).toBeDisabled();
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
    await expect(csv).toContainText('Exporting messages…');
    await signalWorkers('SIGCONT');
    // Then only the result, with nothing left to export.
    await expect(csv.getByRole('status')).toHaveText("File 'out.csv' generated. It contains 3 messages.");
    await expect(exportButton).toHaveCount(0);
    await expect(csv.getByRole('button', { name: 'Close' })).toBeFocused();
    await page.screenshot({ path: 'test-results/export.png' });
    const shown = await watchShownFiles();
    await csv.getByRole('button', { name: 'Open folder' }).click();
    await expect.poll(shown).toEqual([csvFile]);
    await csv.getByRole('button', { name: 'Close' }).click();
    const written = readFileSync(csvFile, 'utf8');
    expect(written.startsWith('\ufeff"PutTimestamp","Format","Priority","Length","Data","CCSID","Encoding","Hex"\r\n')).toBe(true);
    expect(written).toContain(`"${marker} ""two"" é"`);
    expect(written).toContain(`"${marker} 10 €\nsecond line","5348","546","`);
    expect(readdirSync(userData).filter((f) => f.endsWith('.part'))).toEqual([]);

    // Forward one message, then delete it there.
    await grid.getByRole('row').filter({ hasText: 'two' }).getByRole('checkbox').check();
    await list.getByRole('button', { name: 'Forward…' }).click();
    const forward = page.getByRole('dialog', { name: 'Forward messages' });
    const move = forward.getByRole('button', { name: 'Move' });
    await move.click();
    await expect(forward).toContainText('Enter the name of a queue');
    await expect(forward.getByLabel('Queue', { exact: true })).toBeFocused();
    await page.screenshot({ path: 'test-results/forward-missing.png' });
    await forward.getByLabel('Queue', { exact: true }).fill('DEV.QUEUE.1');
    await expect(forward).toContainText('The messages are on this queue already');
    await move.click(); // moves nothing
    await expect(forward.getByLabel('Queue', { exact: true })).toBeFocused();
    await forward.getByLabel('Queue', { exact: true }).fill('DEV.QUEUE.3');
    await forward.getByRole('button', { name: 'Move' }).click();
    await expect(forward).toHaveCount(0);
    await search(marker, 'Search from top');
    await expect(status.locator('.count')).toContainText('of 2 selected');

    const removeAll = async (count: number) => {
      const view = page.locator('section.messages').locator('visible=true');
      await view.getByLabel('Text', { exact: true }).fill(marker);
      await view.getByRole('button', { name: 'Search from top' }).click();
      await expect(view.locator('.list-status').locator('.count')).toContainText(`of ${count} selected`);
      // Only this test's messages: others may use the queue.
      for (const row of await view.getByRole('row').filter({ hasText: marker }).all()) await row.getByRole('checkbox').check();
      await view.getByRole('button', { name: 'Delete…' }).click();
      const confirm = page.getByRole('dialog', { name: 'Delete messages' });
      await expect(confirm).toContainText(`You are going to delete ${count} message(s)`);
      await expect(confirm.getByRole('button', { name: 'No' })).toBeFocused();
      await page.screenshot({ path: 'test-results/delete.png' });
      await confirm.getByRole('button', { name: 'Yes' }).click();
      await expect(confirm).toHaveCount(0);
      await expect(view.locator('.list-status').locator('.count')).toContainText('of 0 selected');
    };
    await removeAll(2);

    // The connection form opens the other queue by name.
    await menu('File', 'Open Remote Queue…');
    await page.getByLabel('Queue (empty: choose from a list)').fill('DEV.QUEUE.3');
    await connect(adminPassword);
    await expect(page.getByRole('tab', { name: 'DEV.QUEUE.3@QM1' })).toHaveAttribute('aria-selected', 'true');
    await removeAll(1);
  });

  test('puts a message from the queue list (EXP actions)', async () => {
    await connect(adminPassword);
    const grid = page.getByRole('table', { name: 'Queues' });
    const put = page.getByRole('button', { name: 'Put message…' });
    await expect(put).toBeDisabled();
    await grid.getByLabel('Select DEV.QUEUE.1').check();
    await put.click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await grid.getByLabel('Select DEV.QUEUE.2').check();
    await expect(put).toBeDisabled(); // one queue at a time
  });

  test.describe('admin actions', () => {
    const removeObjects = [
      'ALTER QMGR MAXUMSGS(10000)', // the default
      '-STOP CHANNEL(MQX.E2E.SDR) MODE(TERMINATE) STATUS(INACTIVE)',
      '-STOP LISTENER(MQX.E2E.LISTENER)',
      '-DELETE CHANNEL(MQX.E2E.SDR)',
      '-DELETE LISTENER(MQX.E2E.LISTENER)',
      '-DELETE QALIAS(MQX.E2E.ALIAS)',
      '-DELETE QLOCAL(MQX.E2E.A) PURGE',
      '-DELETE QLOCAL(MQX.E2E.B) PURGE',
      '-DELETE QLOCAL(MQX.E2E.XMIT) PURGE',
    ];
    test.beforeEach(() =>
      mqsc(
        ...removeObjects,
        'DEFINE QLOCAL(MQX.E2E.A) REPLACE GET(ENABLED) PUT(ENABLED)',
        'DEFINE QLOCAL(MQX.E2E.B) REPLACE GET(ENABLED) PUT(ENABLED)',
        'DEFINE QALIAS(MQX.E2E.ALIAS) REPLACE TARGET(MQX.E2E.B)',
        'DEFINE QLOCAL(MQX.E2E.XMIT) REPLACE USAGE(XMITQ)',
        // Nothing listens on port 1, so the channel keeps retrying.
        "DEFINE CHANNEL(MQX.E2E.SDR) CHLTYPE(SDR) REPLACE CONNAME('localhost(1)') XMITQ(MQX.E2E.XMIT)",
        'DEFINE LISTENER(MQX.E2E.LISTENER) TRPTYPE(TCP) REPLACE PORT(14998) CONTROL(MANUAL)',
      ),
    );
    test.afterEach(async () => {
      mqsc(...removeObjects);
      // A channel or listener that was still stopping could not be deleted yet.
      await new Promise((done) => setTimeout(done, 1500));
      mqsc(...removeObjects);
    });

    const visible = (name: string) => page.getByRole('button', { name, exact: true }).locator('visible=true');
    const rowOf = (table: string, name: string) => page.getByRole('table', { name: table }).getByRole('row').filter({ has: page.getByLabel(`Select ${name}`, { exact: true }) });
    const menuItem = (name: string) => page.getByRole('menuitem', { name, exact: true });

    test('changes the get and put status and empties queues (spec 04 §2.3)', async () => {
      const messages = Array.from({ length: 5 }, (_, i) => ({ text: `message ${i}` }));
      putMessages('MQX.E2E.A', messages);
      putMessages('MQX.E2E.B', messages);
      await connect(adminPassword);
      await page.getByLabel('Name contains').fill('MQX.E2E.');
      const a = rowOf('Queues', 'MQX.E2E.A');
      const b = rowOf('Queues', 'MQX.E2E.B');
      await expect(a).toContainText('5');

      // Depths over the warning are marked, in line with the others (EXP-030).
      putMessages('MQX.E2E.XMIT', messages.slice(0, 3));
      const warnOver = (depthWarningThreshold: string) =>
        page.evaluate(async (threshold) => {
          const { settings } = await window.mqx.getSettings();
          await window.mqx.saveSettings({ ...settings, depthWarningThreshold: threshold });
        }, depthWarningThreshold);
      await warnOver('4');
      await visible('Refresh').click();
      const xmit = rowOf('Queues', 'MQX.E2E.XMIT').getByRole('cell').nth(3);
      await expect(xmit).toHaveText('3');
      await expect(xmit.locator('.flag')).toHaveCount(0);
      await expect(a.getByTitle('Over 4 messages')).toHaveText('⚠ 5');
      const right = (cell: Locator) =>
        cell.evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el.querySelector('.flag') ?? el);
          return range.getBoundingClientRect().right;
        });
      expect(await right(a.getByRole('cell').nth(3))).toBeCloseTo(await right(xmit), 0);
      await page.screenshot({ path: 'test-results/depth-warning.png' });
      await page.emulateMedia({ colorScheme: 'light' });
      await page.screenshot({ path: 'test-results/depth-warning-light.png' });
      await page.emulateMedia({ colorScheme: null });
      await warnOver('80%');
      await expect(a.locator('.flag', { hasText: '5' })).toHaveCount(0);

      // Two queues at once, from the toolbar.
      await a.getByRole('checkbox').check();
      await b.getByRole('checkbox').check();
      await visible('More').click();
      await expect(menuItem('Get: allow')).toBeFocused();
      await page.screenshot({ path: 'test-results/queue-menu.png' });
      await page.emulateMedia({ colorScheme: 'light' });
      await page.screenshot({ path: 'test-results/queue-menu-light.png' });
      await page.emulateMedia({ colorScheme: null });
      await menuItem('Get: inhibit').click();
      await expect(a).toContainText('Inhibited');
      await expect(b).toContainText('Inhibited');
      await expect(a.locator('.flag.inhibited .icon')).toBeVisible(); // UI-070
      // Get is inhibited here and allowed for the alias: the labels are in line on both sides.
      const sides = async (row: Locator, flag: string) => {
        const box = await row.locator(`.flag.${flag}`).first().boundingBox();
        return [box?.x, box?.width];
      };
      const alias = rowOf('Queues', 'MQX.E2E.ALIAS');
      expect(await sides(a, 'inhibited')).toEqual(await sides(alias, 'allowed'));
      await page.screenshot({ path: 'test-results/inhibited.png' });
      await page.emulateMedia({ colorScheme: 'light' });
      await page.screenshot({ path: 'test-results/inhibited-light.png' });
      await page.emulateMedia({ colorScheme: null });

      // Emptying message by message needs get: the error stays, and the other queue is tried too (UI-032).
      await visible('More').click();
      await menuItem('Clear (delete)…').click();
      const dialog = page.getByRole('dialog', { name: 'Empty queues' });
      await expect(dialog).toContainText('MQX.E2E.A');
      await expect(dialog.getByRole('button', { name: 'No' })).toBeFocused();
      await page.screenshot({ path: 'test-results/empty-queues.png' });
      await dialog.getByRole('button', { name: 'Yes' }).click();
      const errors = page.locator('.job-errors');
      await expect(errors.getByRole('listitem')).toHaveCount(2);
      await expect(errors).toContainText('MQRC_GET_INHIBITED');
      await page.screenshot({ path: 'test-results/action-errors.png' });
      await errors.getByRole('button', { name: 'Close' }).click();
      await expect(errors).toHaveCount(0);

      // One queue, from its context menu, whatever is selected.
      await a.click({ button: 'right' });
      await menuItem('Clear (truncate)…').click();
      await expect(dialog).not.toContainText('MQX.E2E.B');
      await dialog.getByRole('button', { name: 'Yes' }).click();
      await expect(a.getByRole('cell').nth(3)).toHaveText('0');
      await expect(b.getByRole('cell').nth(3)).toHaveText('5');

      await visible('More').click();
      await menuItem('Get: allow').click();
      await expect(b).not.toContainText('Inhibited');

      // Through an alias: the row of the queue behind it is read again too. Truncate is not possible there.
      await alias.click({ button: 'right' });
      await expect(menuItem('Clear (truncate)…')).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
      await alias.click({ button: 'right' });
      await menuItem('Clear (delete)…').click();
      await expect(dialog).toContainText('alias: this deletes the messages of MQX.E2E.B');
      await dialog.getByRole('button', { name: 'Yes' }).click();
      await expect(b.getByRole('cell').nth(3)).toHaveText('0');

      // EXP-027: a system queue only after typing its name. Not confirmed here.
      await page.getByLabel('System objects').check();
      await page.getByLabel('Name contains').fill('SYSTEM.DEFAULT.LOCAL');
      await rowOf('Queues', 'SYSTEM.DEFAULT.LOCAL.QUEUE').click({ button: 'right' });
      await menuItem('Clear (delete)…').click();
      await expect(dialog.getByRole('button', { name: 'Yes' })).toBeDisabled();
      await dialog.getByLabel('Type SYSTEM.DEFAULT.LOCAL.QUEUE').fill('SYSTEM.DEFAULT.LOCAL.QUEUE');
      await expect(dialog.getByRole('button', { name: 'Yes' })).toBeEnabled();
      await page.screenshot({ path: 'test-results/empty-system-queue.png' });
      await dialog.getByRole('button', { name: 'No' }).click();
    });

    test('shows the progress of a long action, which can be cancelled (UI-030)', async () => {
      const count = 1000; // more than MQ takes in one unit of work here
      mqsc('ALTER QMGR MAXUMSGS(500)');
      putMessages('MQX.E2E.A', [{ text: 'bulk', count }]);
      await connect(adminPassword);
      await rowOf('Queues', 'MQX.E2E.A').getByText('MQX.E2E.A').dblclick();
      const list = page.locator('section.messages');
      const status = list.locator('.list-status');
      const popup = list.locator('.progress-popup');
      await expect(status).toHaveAttribute('aria-busy', 'false');
      // Waits for the first messages, then stops the worker, so that the pop-up shows.
      const holdWorker = async () => {
        await expect.poll(() => list.locator('.grid-line progress').getAttribute('value', { timeout: 1000 }), { intervals: [20] }).toMatch(/^[1-9]/u);
        expect(await signalWorkers('SIGSTOP')).toBe(1);
      };
      // UI-036: what the icon of the app gets.
      await app.evaluate(({ BrowserWindow }) => {
        const bars: number[] = [];
        Object.assign(globalThis, { bars });
        const win = BrowserWindow.getAllWindows()[0];
        if (win) win.setProgressBar = (value) => void bars.push(value);
      });
      const bars = () => app.evaluate(() => (globalThis as unknown as { bars: number[] }).bars);
      const tab = page.getByRole('tab', { name: 'MQX.E2E.A@QM1' });
      const tabWidth = async () => (await tab.boundingBox())?.width;
      const quietWidth = await tabWidth();
      await expect(tab).toHaveAttribute('aria-busy', 'false');
      await list.getByLabel('Limit').fill(String(count));
      // Nothing in the footer or above the list may move while the numbers grow.
      await page.evaluate(() => {
        const seen = new Set<string>();
        Object.assign(window, { seenPlaces: seen });
        const look = () => {
          const places = [...document.querySelectorAll('section.messages:not([hidden]) :is(.list-status > *, .toolbar > *, .grid)')].map((e) => Math.round(e.getBoundingClientRect().left) + ',' + Math.round(e.getBoundingClientRect().top));
          if (places.length > 0) seen.add(places.join(' ')); // none while another tab is in front
          requestAnimationFrame(look);
        };
        look();
      });
      await slowWorkers();
      await list.getByRole('button', { name: 'Search from top' }).click();
      await expect(list.locator('.grid-line progress')).toBeVisible();
      await holdWorker();
      await expect(popup).toContainText(/Browsing messages….*\d+ \/ 1000/u);
      await expect(tab).toHaveAttribute('aria-busy', 'true');
      await expect(tab.locator('.icon-working')).toBeVisible();
      expect(await tabWidth()).toBe(quietWidth);
      await expect.poll(async () => (await bars()).at(-1)).toBeGreaterThan(0);
      // Only Cancel works in this tab, with the mouse and with the keyboard. Other tabs are free.
      const limit = list.getByLabel('Limit');
      const box = await limit.boundingBox();
      if (box) await page.mouse.click(box.x + 5, box.y + 5);
      await page.keyboard.type('9');
      await expect(limit).toHaveValue(String(count));
      expect(await list.evaluate((el) => [...el.querySelectorAll<HTMLElement>('input, select, button, [tabindex]')].filter((e) => !e.closest('[inert]')).map((e) => e.innerText.split('\n')[0]))).toEqual(['Browsing messages…', 'Cancel']);
      await page.getByRole('tab', { name: 'QM1', exact: true }).click();
      await page.getByLabel('Name contains').fill('MQX.E2E');
      await tab.click();
      await page.screenshot({ path: 'test-results/progress.png' });
      expect(await page.evaluate(() => [...document.querySelectorAll('.content')].map((e) => e.scrollWidth - e.clientWidth))).toEqual([0]);
      await signalWorkers('SIGCONT');
      await expect(status.locator('.count')).toContainText(`of ${count} selected`, { timeout: 30_000 });
      await expect(popup).toHaveCount(0);
      await expect(status).toHaveAttribute('aria-busy', 'false');
      await expect(tab).toHaveAttribute('aria-busy', 'false');
      await expect.poll(async () => (await bars()).at(-1)).toBe(-1);
      expect(await page.evaluate(() => [...(window as unknown as { seenPlaces: Set<string> }).seenPlaces])).toHaveLength(1);

      const forward = async (beforeStart?: () => Promise<void>) => {
        await list.getByLabel('Select all shown').check();
        await list.getByRole('button', { name: 'Forward…' }).click();
        const dialog = page.getByRole('dialog', { name: 'Forward messages' });
        await dialog.getByLabel('Queue', { exact: true }).fill('MQX.E2E.NONE');
        await dialog.getByRole('button', { name: 'Move' }).click();
        await expect(dialog.getByRole('alert')).toContainText('does not exist');
        await dialog.getByLabel('Queue', { exact: true }).fill('SYSTEM.DEFAULT.MODEL.QUEUE');
        await dialog.getByRole('button', { name: 'Move' }).click();
        await expect(dialog.getByRole('alert')).toContainText('is a model queue');
        await dialog.getByLabel('Queue', { exact: true }).fill('MQX.E2E.B');
        await beforeStart?.();
        await dialog.getByRole('button', { name: 'Move' }).click();
        await expect(dialog).toHaveCount(0);
      };
      await forward(slowWorkers);
      await expect(list.locator('.grid-line progress')).toBeVisible(); // at once, the pop-up only after a second
      await holdWorker(); // until Cancel
      await expect(popup).toContainText(/Forwarding messages….*[1-9]\d* \/ \d+/u);
      // CON-061: closing the tab would stop it.
      await page.getByRole('button', { name: 'Close MQX.E2E.A@QM1' }).click();
      const question = page.getByRole('dialog', { name: 'Close MQX.E2E.A@QM1' });
      await expect(question).toContainText('An action is still running');
      await question.getByRole('button', { name: 'Keep open' }).click();
      // The tab shows that it is working while another one is in front.
      await page.getByRole('tab', { name: 'QM1', exact: true }).click();
      await expect(tab.locator('.icon-working')).toBeVisible();
      await page.screenshot({ path: 'test-results/working-tab.png' });
      await tab.click();
      await popup.getByRole('button', { name: 'Cancel' }).click();
      await signalWorkers('SIGCONT');
      const notice = list.locator('.job-errors');
      await expect(notice).toContainText(/Stopped: \d+ of 1000 messages were moved to MQX\.E2E\.B/u);
      const moved = Number(/Stopped: (\d+)/u.exec(await notice.innerText())?.[1]);
      expect(moved).toBeGreaterThan(0);
      expect(moved).toBeLessThan(count);
      await expect(status.locator('.count')).toContainText(`of ${count - moved} selected`, { timeout: 30_000 }); // none lost, none twice
      await expect(status).toHaveAttribute('aria-busy', 'false');

      await forward(); // what is left can be done before the pop-up shows
      await expect(status.locator('.count')).toContainText('of 0 selected', { timeout: 30_000 });
      await expect(status).toContainText('Depth: 0');
      await expect(notice).toHaveCount(0);
      await page.getByRole('tab', { name: 'QM1', exact: true }).click();
      await page.getByLabel('Name contains').fill('MQX.E2E.B');
      await visible('Refresh').click();
      await expect(rowOf('Queues', 'MQX.E2E.B').getByRole('cell').nth(3)).toHaveText(String(count));
    });

    test('puts with options, puts a whole file, and copies messages (MSG-041, MSG-067 to MSG-069)', async () => {
      const file = join(userData, 'data.bin');
      const choose = (path: string) =>
        app.evaluate(({ dialog }, p) => {
          dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [p] });
        }, path);
      await connect(adminPassword);
      await rowOf('Queues', 'MQX.E2E.A').getByText('MQX.E2E.A').dblclick();
      const list = page.locator('section.messages');
      const status = list.locator('.list-status');
      const grid = list.getByRole('table', { name: 'Messages' });
      await expect(status.locator('.count')).toContainText('of 0 selected');
      await list.getByRole('button', { name: 'Put…' }).click();
      const put = page.getByRole('dialog', { name: 'Put message to MQX.E2E.A' });
      const submit = put.getByRole('button', { name: 'Put', exact: true });
      // Put tells what is missing, and marks it, instead of being disabled (UI-040).
      const content = put.getByLabel('Content');
      const wrong = put.locator('[aria-invalid="true"], [data-invalid="true"]');
      const options = put.locator('details');
      await expect(wrong).toHaveCount(0);
      await submit.click();
      await expect(put).toContainText('Enter the content of the message');
      await expect(content).toBeFocused();
      await expect(wrong).toHaveCount(1);
      const colours = await content.evaluate((el) => [getComputedStyle(el).borderTopColor, getComputedStyle(el).outlineColor, getComputedStyle(document.querySelector('.modal .field-error') ?? el).color]);
      expect(new Set(colours).size).toBe(1); // the focus ring does not hide the red
      await put.getByLabel('From text file').check();
      await expect(wrong).toHaveCount(0); // another source starts without marks
      for (const source of ['From text file', 'Whole file']) {
        await put.getByLabel(source).check();
        await submit.click();
        await expect(put.locator('.field-error').first()).toHaveText('Choose a file');
        await expect(put.getByRole('button', { name: 'Choose file…' })).toBeFocused();
      }
      await put.getByLabel('Single message').check();
      await put.getByText('More options').click();
      await put.getByRole('button', { name: 'Add property' }).click();
      await expect(wrong).toHaveCount(0); // not wrong yet
      await submit.click();
      await expect(content).toBeFocused();
      await expect(wrong).toHaveCount(2);
      await expect(put).toContainText('Enter a name, or remove this property');
      await page.screenshot({ path: 'test-results/put-missing.png' });
      await content.fill('order');
      await expect(wrong).toHaveCount(1);
      await put.locator('summary').click();
      await expect(options).not.toHaveAttribute('open');
      await submit.click();
      await expect(options).toHaveAttribute('open');
      await expect(put.getByLabel('Name of property 1')).toBeFocused();
      await expect(put.getByRole('status')).toHaveText('');
      await put.getByRole('button', { name: 'Remove property 1' }).click();
      await expect(wrong).toHaveCount(0);
      await put.locator('summary').click();
      await page.screenshot({ path: 'test-results/put-closed.png' });
      await put.getByText('More options').click();
      await put.getByLabel('Persistent').selectOption('Yes');
      await put.getByLabel('Expires after').fill('600');
      await put.getByLabel('Message type').selectOption('Request');
      await expect(put).toContainText('A request needs a reply-to queue');
      await submit.click();
      await expect(put.getByLabel('Reply-to queue', { exact: true })).toBeFocused();
      await expect(put.getByRole('status')).toHaveText('');
      await put.getByLabel('Reply-to queue', { exact: true }).fill('MQX.E2E.B');
      await put.getByRole('button', { name: 'Add property' }).click();
      await expect(put.getByLabel('Name of property 1')).toBeFocused();
      await expect(wrong).toHaveCount(0); // the marks of the refused puts are over
      await put.getByLabel('Name of property 1').fill('colour');
      await put.getByLabel('Value of property 1').fill('été');
      await put.getByRole('button', { name: 'Add property' }).click();
      await put.getByLabel('Name of property 2').fill('count');
      await put.getByLabel('Type of property 2').selectOption('Whole number');
      await put.getByLabel('Value of property 2').fill('1.5');
      await expect(put).toContainText('Enter a whole number');
      await submit.click();
      await expect(put.getByLabel('Value of property 2')).toBeFocused();
      await expect(put.getByRole('status')).toHaveText('');
      await put.getByLabel('Value of property 2').fill('42');
      await page.screenshot({ path: 'test-results/put-options.png' });
      await page.emulateMedia({ colorScheme: 'light' });
      await page.screenshot({ path: 'test-results/put-options-light.png' });
      await page.emulateMedia({ colorScheme: null });
      await submit.click();
      await expect(put.getByRole('status')).toContainText('1 message put @');
      await expect(put.locator('summary')).toContainText('(persistence, expiry, request, reply-to, 2 properties)');

      // A binary file keeps its bytes; a text file is written in the CCSID.
      writeFileSync(file, Buffer.from([0, 1, 0xe9, 255]));
      await choose(file);
      await put.getByLabel('Whole file').check();
      await put.getByRole('button', { name: 'Choose file…' }).click();
      await expect(put).toContainText('data.bin: 4 bytes');
      await expect(put.getByLabel(/^As text/u)).not.toBeChecked();
      await expect(put.getByLabel('Format')).toHaveValue('');
      await put.locator('summary').click();
      await page.screenshot({ path: 'test-results/put-file.png' });
      await submit.click();
      await expect(put.getByRole('status')).toContainText('1 message put @');
      const text = join(userData, 'order.txt');
      writeFileSync(text, 'line é\r\nline 2\r\n');
      await choose(text);
      await put.getByRole('button', { name: 'Choose file…' }).click();
      await expect(put.getByLabel(/^As text/u)).toBeChecked();
      await put.getByRole('textbox', { name: 'CCSID' }).fill('500');
      await put.getByLabel('Close after put').check();
      await submit.click();
      await expect(put).toHaveCount(0);
      await expect(status.locator('.count')).toContainText('of 3 selected');
      const sizes = await page.evaluate(async () => {
        const rows = [...document.querySelectorAll('section.messages:not([hidden]) .grid .grid-row:not(.grid-header)')];
        return Promise.resolve(rows.map((r) => [...r.children].slice(3, 5).map((c) => c.textContent)));
      });
      expect(sizes).toEqual([['5', 'MQSTR'], ['4', ''], ['16', 'MQSTR']]);

      // The Properties tab, for text and for other data.
      await grid.getByText('order', { exact: true }).click();
      const details = list.locator('section.details');
      await details.getByRole('tab', { name: 'Properties' }).click();
      const shown = details.getByRole('table', { name: 'Message properties' });
      await expect(shown.getByRole('row', { name: 'colour' })).toContainText('étéText');
      await expect(shown.getByRole('row', { name: 'count' })).toContainText('42Whole number');
      const descriptor = details.getByRole('table', { name: 'Message descriptor' });
      await expect(descriptor.getByRole('row', { name: 'Message type' })).toContainText('MQMT_REQUEST');
      await expect(descriptor.getByRole('row', { name: 'Reply-to queue', exact: false }).first()).toContainText('MQX.E2E.B');
      // IDs are characters too, as in the list.
      const id = descriptor.getByRole('row', { name: 'Message ID' });
      await expect(id).toContainText('AMQ QM1');
      await expect(descriptor.getByRole('row', { name: 'Correlation ID' })).toContainText('none');
      await page.screenshot({ path: 'test-results/properties.png' });
      await list.getByLabel('Show bytes as').selectOption('ebcdic');
      await expect(id).not.toContainText('AMQ QM1');
      await list.getByLabel('Show bytes as').selectOption('cp1252');
      await grid.press('ArrowDown');
      await expect(descriptor.getByRole('row', { name: 'Format' })).toBeVisible();
      await page.screenshot({ path: 'test-results/properties-binary.png' });

      // A copy leaves the messages here, and says that it worked.
      await list.getByLabel('Select all shown').check();
      await list.getByRole('button', { name: 'Forward…' }).click();
      const forward = page.getByRole('dialog', { name: 'Forward messages' });
      await expect(forward.getByLabel('Move')).toBeChecked();
      await forward.getByLabel('Copy').check();
      await forward.getByLabel('Queue', { exact: true }).fill('MQX.E2E.B');
      await page.screenshot({ path: 'test-results/forward-copy.png' });
      await forward.getByRole('button', { name: 'Copy' }).click();
      await expect(list.locator('.job-result')).toContainText('3 messages were copied to MQX.E2E.B.');
      await expect(status.locator('.count')).toContainText('3 of 3 selected');
      await page.screenshot({ path: 'test-results/copied.png' });
      await expect(grid.getByRole('row')).toHaveCount(4);
      await page.getByRole('tab', { name: 'QM1', exact: true }).click();
      await page.getByLabel('Name contains').fill('MQX.E2E.');
      await visible('Refresh').click();
      await expect(rowOf('Queues', 'MQX.E2E.B').getByRole('cell').nth(3)).toHaveText('3');
      await expect(rowOf('Queues', 'MQX.E2E.A').getByRole('cell').nth(3)).toHaveText('3');
    });

    test('moves and selects with the keyboard in lists (UI-052)', async () => {
      putMessages('MQX.E2E.A', Array.from({ length: 60 }, (_, i) => ({ text: `message ${i + 1}` })));
      const all = process.platform === 'darwin' ? 'Meta+a' : 'Control+a';
      await connect(adminPassword);
      await page.getByLabel('Name contains').fill('MQX.E2E.');
      const queues = page.getByRole('table', { name: 'Queues' });
      const currentQueue = queues.locator('[aria-current]');
      await rowOf('Queues', 'MQX.E2E.B').getByText('MQX.E2E.B').click();
      await expect(currentQueue).toContainText('MQX.E2E.B');
      await page.keyboard.press('Home');
      await expect(currentQueue).toContainText('MQX.E2E.A');
      await page.keyboard.press('Space');
      await expect(page.getByLabel('Select MQX.E2E.A', { exact: true })).toBeChecked();
      await page.keyboard.press('Space');
      await expect(page.getByLabel('Select MQX.E2E.A', { exact: true })).not.toBeChecked();
      await page.keyboard.press('Enter');

      const list = page.locator('section.messages');
      const count = list.locator('.list-status .count');
      const grid = list.getByRole('table', { name: 'Messages' });
      const current = grid.locator('[aria-current]');
      await expect(count).toContainText('0 of 60 selected');
      await grid.getByText('message 2', { exact: true }).click();
      await page.keyboard.press('Shift+ArrowDown');
      await page.keyboard.press('Shift+ArrowDown');
      await expect(count).toContainText('3 of 60 selected');
      await page.keyboard.press('Shift+ArrowUp');
      await expect(count).toContainText('2 of 60 selected');
      await page.keyboard.press('End');
      await expect(current).toContainText('message 60');
      await expect(current.getByRole('cell').nth(1)).toBeInViewport({ ratio: 1 });
      await expect(count).toContainText('2 of 60 selected');
      await page.screenshot({ path: 'test-results/list-keys.png' });
      await page.keyboard.press('PageUp');
      await expect(current).not.toContainText('message 60');
      await page.keyboard.press('PageDown');
      await expect(current).toContainText('message 60');
      await page.keyboard.press('Shift+Home');
      await expect(count).toContainText('60 of 60 selected');
      await expect(current.getByRole('cell').nth(1)).toBeInViewport({ ratio: 1 });

      // Space on a checkbox is for that checkbox; moving on from it works.
      await grid.getByLabel('Select message 3', { exact: true }).click();
      await expect(count).toContainText('59 of 60 selected');
      await page.keyboard.press('Space');
      await expect(count).toContainText('60 of 60 selected');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Space');
      await expect(grid.getByLabel('Select message 4', { exact: true })).not.toBeChecked();
      await page.keyboard.press(all);
      await expect(count).toContainText('60 of 60 selected');

      // In a text field the keys are for the text.
      await list.getByRole('button', { name: 'None', exact: true }).click();
      await list.getByLabel('Text', { exact: true }).fill('a b');
      await page.keyboard.press(all);
      await page.keyboard.press('Space');
      await expect(list.getByLabel('Text', { exact: true })).toHaveValue(' ');
      await expect(count).toContainText('0 of 60 selected');
    });

    test('takes the chosen one of messages with the same IDs (MSG-012)', async () => {
      const id = randomUUID().replaceAll('-', '').padEnd(48, '0');
      putMessages('MQX.E2E.A', [{ text: 'FIRST', id }, { text: 'SECOND', id }, { text: 'THIRD', id }]);
      await connect(adminPassword);
      await rowOf('Queues', 'MQX.E2E.A').getByText('MQX.E2E.A').dblclick();
      const list = page.locator('section.messages');
      const grid = list.getByRole('table', { name: 'Messages' });
      await expect(grid.getByRole('row')).toHaveCount(4);

      // Copied from a list without the first message.
      await list.getByLabel('Text', { exact: true }).fill('SECOND');
      await list.getByLabel('Text', { exact: true }).press('Enter');
      await expect(grid.getByRole('row')).toHaveCount(2);
      await grid.getByText('SECOND', { exact: true }).click();
      await expect(list.locator('section.details')).toContainText('SECOND');
      await list.getByLabel('Select all shown').check();
      await list.getByRole('button', { name: 'Forward…' }).click();
      const forward = page.getByRole('dialog', { name: 'Forward messages' });
      await forward.getByLabel('Copy').check();
      await forward.getByLabel('Queue', { exact: true }).fill('MQX.E2E.B');
      await forward.getByRole('button', { name: 'Copy' }).click();
      await expect(list.locator('.job-result')).toContainText('1 message was copied to MQX.E2E.B.');

      await list.getByRole('button', { name: 'Delete…' }).click();
      await page.getByRole('dialog', { name: 'Delete messages' }).getByRole('button', { name: 'Yes' }).click();
      await expect(grid.getByRole('row')).toHaveCount(1);
      await list.getByLabel('Text', { exact: true }).fill('');
      await list.getByLabel('Text', { exact: true }).press('Enter');
      await expect(grid.getByRole('row')).toHaveCount(3);
      await expect(grid).toContainText('FIRST');
      await expect(grid).toContainText('THIRD');

      // Moved in the order of the queue, however the list is sorted.
      await grid.getByRole('button', { name: '#', exact: true }).click();
      await expect(grid.getByRole('row').nth(1)).toContainText('THIRD');
      await list.getByLabel('Select all shown').check();
      await list.getByRole('button', { name: 'Forward…' }).click();
      await forward.getByLabel('Queue', { exact: true }).fill('MQX.E2E.B');
      await forward.getByRole('button', { name: 'Move' }).click();
      await expect(grid.getByRole('row')).toHaveCount(1);

      await page.getByRole('tab', { name: 'QM1', exact: true }).click();
      await rowOf('Queues', 'MQX.E2E.B').getByText('MQX.E2E.B').dblclick();
      const copied = page.locator('section.messages').locator('visible=true').getByRole('table', { name: 'Messages' });
      await expect(copied.getByRole('row')).toHaveCount(4);
      for (const [i, text] of ['SECOND', 'FIRST', 'THIRD'].entries()) await expect(copied.getByRole('row').nth(i + 1)).toContainText(text);
    });

    test('lets a dump end properly when the window is closed (CON-062, DMP-038)', async () => {
      const file = join(userData, 'q.qdump');
      writeFileSync(file, 'older file');
      putMessages('MQX.E2E.A', [{ text: 'x'.repeat(500), count: 4000 }]);
      await connect(adminPassword);
      await rowOf('Queues', 'MQX.E2E.A').getByText('MQX.E2E.A').dblclick();
      const list = page.locator('section.messages');
      await expect(list.getByLabel('Select message 1', { exact: true })).toBeVisible();
      await app.evaluate(({ dialog }, path) => {
        dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: path });
      }, file);
      await list.getByRole('button', { name: 'Unload…', exact: true }).click();
      const create = page.getByRole('dialog', { name: 'Create Dump' });
      await create.getByRole('button', { name: 'Choose file…' }).click();
      await create.getByLabel('Leave messages in the queue').uncheck();
      await create.getByLabel('Use transactions').check();
      await create.getByLabel('Messages per transaction').fill('9999');
      await slowWorkers();
      await create.getByRole('button', { name: 'OK' }).click();
      const unfinished = () => readdirSync(userData).filter((f) => f.startsWith('q.qdump.'));
      await expect.poll(unfinished).toHaveLength(1);

      const ended = app.waitForEvent('close');
      await signalWorkers('SIGCONT');
      await app.evaluate(({ app: electronApp, BrowserWindow }) => {
        electronApp.on('window-all-closed', () => electronApp.quit()); // as on Windows and Linux
        setTimeout(() => BrowserWindow.getAllWindows()[0]?.close());
      });
      await ended;
      expect(unfinished()).toEqual([]);
      expect(readFileSync(file, 'utf8')).toBe('older file');

      await start();
      await connect(adminPassword);
      await expect(rowOf('Queues', 'MQX.E2E.A').getByRole('cell').nth(3)).toHaveText(/^4.?000$/u);
    });

    test('changes the queue of a message list (spec 05 §5)', async () => {
      putMessages('MQX.E2E.A', [{ text: 'one' }, { text: 'two' }]);
      await connect(adminPassword);
      await rowOf('Queues', 'MQX.E2E.A').getByText('MQX.E2E.A').dblclick();
      const list = page.locator('section.messages');
      const status = list.locator('.list-status');
      await expect(status.locator('.count')).toContainText('of 2 selected');
      await list.getByRole('button', { name: 'Queue', exact: true }).click();
      await menuItem('Put: inhibit').click();
      await expect(status.getByTitle('Put inhibited')).toBeVisible();
      // UI-030: the largest numbers fit, so the sections after them stay in place.
      const moved = await status.evaluate((bar) => {
        const sections = [...bar.children].map((el) => el as HTMLElement);
        const places = () => sections.map((el) => el.offsetLeft);
        const before = places();
        for (const [name, label] of [['depth', 'Depth'], ['uncommitted', 'Uncommitted']] as const) {
          const section = bar.querySelector(`.${name}`);
          if (section) section.textContent = `${label}: 999999999`;
        }
        return places().map((left, i) => left - (before[i] ?? 0));
      });
      expect(moved.every((by) => by === 0)).toBe(true);
      // Last update is at the same place in every tab, also before the first one.
      const updated = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('.list-status')].map((bar) => {
          const el = bar.querySelector<HTMLElement>('.updated');
          for (let up: HTMLElement | null = bar; up; up = up.parentElement) if (up.hidden) up.dataset['wasHidden'] = '';
          document.querySelectorAll<HTMLElement>('[data-was-hidden]').forEach((h) => (h.hidden = false));
          const place = () => `${el?.offsetLeft}+${el?.offsetWidth}`;
          const places = [place()];
          const text = el?.textContent ?? '';
          if (el) el.textContent = 'Last update: --:--:--';
          places.push(place());
          if (el) el.textContent = text;
          document.querySelectorAll<HTMLElement>('[data-was-hidden]').forEach((h) => {
            h.hidden = true;
            delete h.dataset['wasHidden'];
          });
          return places;
        }),
      );
      expect(updated).toHaveLength(2); // the queue list and the message list
      expect(new Set(updated.flat()).size).toBe(1);
      // The connection takes the rest of the bar: only its padding is left.
      await expect(list.locator('.grid-line progress')).toHaveCount(0);
      const left = await status.evaluate((bar) => bar.getBoundingClientRect().right - (bar.querySelector('.connection')?.getBoundingClientRect().right ?? 0));
      expect(left).toBeLessThanOrEqual(process.platform === 'darwin' ? 14 : 8);
      await page.screenshot({ path: 'test-results/put-inhibited.png' });
      await expect(status.getByTitle('Get allowed')).toBeVisible();
      await list.getByRole('button', { name: 'Queue', exact: true }).click();
      await menuItem('Clear (delete)…').click();
      await page.getByRole('dialog', { name: 'Empty queues' }).getByRole('button', { name: 'Yes' }).click();
      await expect(status.locator('.count')).toContainText('of 0 selected');
    });

    test('starts, stops, resets and resolves a channel (spec 04 §3.3)', async () => {
      await connect(adminPassword);
      await page.getByRole('tab', { name: 'Channels' }).click();
      const sender = rowOf('Channels', 'MQX.E2E.SDR');
      const own = rowOf('Channels', 'DEV.ADMIN.SVRCONN');
      await expect(sender).toContainText('Inactive');

      await own.getByRole('checkbox').check();
      await expect(visible('Reset…')).toBeDisabled(); // EXP-045
      await visible('Stop…').click();
      const stop = page.getByRole('dialog', { name: 'Stop channel' });
      await expect(stop).toContainText('You are connected through DEV.ADMIN.SVRCONN');
      await page.screenshot({ path: 'test-results/stop-channel.png' });
      await stop.getByRole('button', { name: 'Cancel' }).click();
      await own.getByRole('checkbox').uncheck();

      await sender.getByRole('checkbox').check();
      await visible('Start').click();
      await expect(sender).toContainText(/Binding|Starting|Retrying/u);
      await visible('Stop…').click();
      await expect(stop).not.toContainText('You are connected through');
      await stop.getByLabel('Mode').selectOption('force');
      await stop.getByRole('button', { name: 'OK' }).click();
      await expect(sender).toContainText('Stopped', { timeout: 10_000 });
      const stopped = sender.locator('.status-bad');
      await expect(stopped.locator('.icon')).toBeVisible(); // UI-070
      // A cell with an icon has its text as tooltip only when it is cut off.
      const cell = sender.getByRole('cell').filter({ hasText: 'Stopped' });
      await cell.hover();
      await expect(cell).not.toHaveAttribute('title');
      await sender.getByRole('cell').nth(1).hover();
      await cell.evaluate((el) => (el.style.width = '50px'));
      await cell.hover();
      await expect(cell).toHaveAttribute('title', 'Stopped');
      await cell.evaluate((el) => (el.style.width = ''));
      await page.screenshot({ path: 'test-results/channel-status.png' });
      await sender.click({ button: 'right' });
      await expect(menuItem('Start')).toBeVisible();
      await page.emulateMedia({ colorScheme: 'light' });
      await page.screenshot({ path: 'test-results/channel-menu-light.png' });
      await page.emulateMedia({ colorScheme: null });
      await page.keyboard.press('Escape');

      await visible('Reset…').click();
      const reset = page.getByRole('dialog', { name: 'Reset channel' });
      await reset.getByLabel('Message sequence number').fill('0');
      await reset.getByRole('button', { name: 'OK' }).click();
      await expect(reset.getByLabel('Message sequence number')).toBeFocused(); // still open (UI-040)
      await reset.getByLabel('Message sequence number').fill('5');
      await reset.getByRole('button', { name: 'OK' }).click();
      await expect(reset).toHaveCount(0);
      await visible('Resolve…').click();
      const resolve = page.getByRole('dialog', { name: 'Resolve channel' });
      await resolve.getByLabel('Backout (send them again)').check();
      await page.screenshot({ path: 'test-results/resolve-channel.png' });
      await resolve.getByRole('button', { name: 'OK' }).click();
      await expect(visible('Start')).toBeEnabled();
      await expect(page.locator('.job-errors')).toHaveCount(0);
    });

    test('starts and stops a listener (EXP-051)', async () => {
      await connect(adminPassword);
      await page.getByRole('tab', { name: 'Listeners' }).click();
      const listener = rowOf('Listeners', 'MQX.E2E.LISTENER');
      await expect(listener).toContainText('Stopped');
      await listener.getByRole('checkbox').check();
      await visible('Start').click();
      await expect(listener).toContainText('Running', { timeout: 10_000 });
      await visible('Stop…').click();
      await page.getByRole('dialog', { name: 'Stop listener' }).getByRole('button', { name: 'Yes' }).click();
      await expect(listener).toContainText('Stopped', { timeout: 10_000 });
    });
  });

  test.describe('dumps', () => {
    test.beforeEach(() => mqsc('-DELETE QLOCAL(MQX.E2E.DUMP) PURGE', 'DEFINE QLOCAL(MQX.E2E.DUMP) REPLACE'));
    test.afterEach(() => mqsc('-DELETE QLOCAL(MQX.E2E.DUMP) PURGE'));

    test('unloads messages to a file and loads them back (spec 06)', async () => {
      const marker = randomUUID().slice(0, 8);
      const all = join(userData, 'all.qdump');
      const one = join(userData, 'one.qdump');
      const bad = join(userData, 'bad.qdump');
      writeFileSync(bad, 'N\nX 41\n\nN\nX 4G\n');
      const files = (save: string, open: string) =>
        app.evaluate(
          ({ dialog }, [s, o]) => {
            dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: s ?? '' });
            dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [o ?? ''] });
          },
          [save, open],
        );
      putMessages('MQX.E2E.DUMP', [{ text: `${marker} "one" ~` }, { text: `${marker} two` }, { base64: 'AAH/', format: '' }]);

      await menu('File', 'Open Remote Queue…');
      await connect(adminPassword);
      const picker = page.getByRole('dialog', { name: 'Open queue on QM1' });
      await picker.getByLabel('Queue', { exact: true }).fill('MQX.E2E.DUMP');
      await picker.getByRole('button', { name: 'Open' }).click();
      const list = page.locator('section.messages');
      const rows = list.getByRole('table', { name: 'Messages' }).getByRole('row');
      const selectMessage = (n: number) => list.getByLabel(`Select message ${n}`, { exact: true });
      const result = list.locator('.job-result');
      const button = (name: string) => list.getByRole('button', { name, exact: true });
      await expect(selectMessage(3)).toBeVisible();

      // One selected message, which stays on the queue, as text and with a column.
      await files(one, bad);
      await selectMessage(2).check();
      await button('Unload…').click();
      const create = page.getByRole('dialog', { name: 'Create Dump' });
      await create.getByRole('button', { name: 'OK' }).click();
      await expect(create).toContainText('Choose the file to write'); // UI-040
      await expect(create.getByRole('button', { name: 'Choose file…' })).toBeFocused();
      await page.screenshot({ path: 'test-results/create-dump-missing.png' });
      await create.getByRole('button', { name: 'Choose file…' }).click();
      await expect(create.getByLabel('Only selected messages (1)')).toBeChecked();
      await create.getByLabel('Write text as ASCII, not hex').check();
      await page.screenshot({ path: 'test-results/create-dump.png' });
      await create.getByLabel('Write file header').uncheck();
      await expect(create).toContainText("IBM's dmpmqmsg refuses files without a header.");
      await page.screenshot({ path: 'test-results/create-dump-no-header.png' });
      await create.getByLabel('Write file header').check();
      await expect(create).not.toContainText('dmpmqmsg');
      await create.getByRole('button', { name: 'OK' }).click();
      await expect(result).toContainText("File 'one.qdump' generated. It contains 1 message(s).");
      expect(readFileSync(one, 'utf8')).toMatch(new RegExp(`^S "${marker} two"$`, 'mu'));
      const shown = await watchShownFiles();
      await list.getByRole('button', { name: 'Open folder' }).click();
      await expect.poll(shown).toEqual([one]);
      expect(await page.evaluate((fileId) => window.mqx.showFile(fileId), randomUUID())).toMatchObject({ ok: false });

      // Only messages with a correlation ID: none has this one (DMP-033).
      await selectMessage(2).uncheck();
      await files(join(userData, 'none.qdump'), bad);
      await button('Unload…').click();
      await create.getByRole('button', { name: 'Choose file…' }).click();
      await create.getByLabel('Correlation ID').fill('ABC');
      await expect(create).toContainText('up to 48 hexadecimal digits');
      await create.getByRole('button', { name: 'OK' }).click();
      await expect(create.getByLabel('Correlation ID')).toBeFocused();
      await create.getByLabel('Correlation ID').fill('AB CD');
      await page.screenshot({ path: 'test-results/create-dump-filter.png' });
      await create.getByRole('button', { name: 'OK' }).click();
      await expect(result).toContainText("File 'none.qdump' generated. It contains 0 message(s).");
      await selectMessage(2).check();

      // All messages, taken off the queue.
      await files(all, bad);
      await selectMessage(2).uncheck();
      await button('Unload…').click();
      await expect(create.getByLabel('Only selected messages (0)')).toBeDisabled();
      await create.getByRole('button', { name: 'Choose file…' }).click();
      await create.getByLabel('Leave messages in the queue').uncheck();
      await create.getByLabel('Use transactions').check();
      await create.getByLabel('Messages per transaction').fill('0');
      await create.getByRole('button', { name: 'OK' }).click();
      await expect(create.getByLabel('Messages per transaction')).toBeFocused(); // nothing was removed
      await create.getByLabel('Messages per transaction').fill('2');
      await expect(create.getByTitle('Translates the message data to another code page')).toHaveText('Use conversion');
      await create.getByLabel('Use conversion').check();
      await create.getByLabel('Convert IDs from EBCDIC to ASCII').check();
      await page.screenshot({ path: 'test-results/create-dump-remove.png' });
      await create.getByLabel('Convert IDs from EBCDIC to ASCII').uncheck();
      await create.getByLabel('Use conversion').uncheck();
      await create.getByRole('button', { name: 'OK' }).click();
      await expect(result).toContainText("File 'all.qdump' generated. It contains 3 message(s).");
      await expect(selectMessage(1)).toHaveCount(0);
      expect(readdirSync(userData).filter((f) => f.endsWith('.part'))).toEqual([]);

      // A file with an error cannot be loaded.
      await button('Load…').click();
      const load = page.getByRole('dialog', { name: 'Load Dump' });
      await load.getByRole('button', { name: 'OK' }).click();
      await expect(load).toContainText('Choose the dump to load');
      await load.getByRole('button', { name: 'Choose file…' }).click();
      await expect(load.getByRole('status')).toHaveText('Dump file Invalid! Badly formed HEX string on line 5.');
      await load.getByRole('button', { name: 'OK' }).click();
      await expect(load.getByRole('button', { name: 'Choose file…' })).toBeFocused();
      await expect(load.getByRole('status')).toHaveText('Dump file Invalid! Badly formed HEX string on line 5.');
      await files(all, join(userData, 'none.qdump'));
      await load.getByRole('button', { name: 'Choose file…' }).click();
      await expect(load.getByRole('status')).toHaveText('Dump file OK. It contains 0 message(s).');
      await load.getByRole('button', { name: 'OK' }).click();
      await expect(load).toContainText('There are no messages to load');
      await files(all, all);
      await load.getByRole('button', { name: 'Choose file…' }).click();
      await expect(load.getByRole('status')).toHaveText('Dump file OK. It contains 3 message(s).');
      await load.getByLabel('Convert IDs from ASCII to EBCDIC (CP500)').check();
      await expect(load).toContainText('Other IDs are damaged');
      await page.screenshot({ path: 'test-results/load-dump.png' });
      await load.getByLabel('Convert IDs from ASCII to EBCDIC (CP500)').uncheck();
      await load.getByRole('button', { name: 'OK' }).click();
      await expect(result).toContainText('3 message(s) loaded.');
      await expect(selectMessage(3)).toBeVisible();
      await expect(rows.filter({ hasText: `${marker} "one" ~` })).toHaveCount(1);
      await page.screenshot({ path: 'test-results/dump-loaded.png' });

      // The page can only use files that were chosen in a dialog.
      const id = randomUUID();
      const refused = await page.evaluate((fileId) => window.mqx.startDump(fileId, { type: 'check', fileId }), id);
      expect(refused).toEqual({ ok: false, error: { message: 'Choose the dump file first', details: {} } });
    });
  });

  test('shows the MQ reason when the password is wrong (CON-010)', async () => {
    await connect('wrong-password');
    await expect(page.getByRole('alert')).toContainText('MQRC_NOT_AUTHORIZED (2035)');
    // The text goes to a stand-in: the clipboard belongs to the person running the tests.
    await page.evaluate(() => {
      navigator.clipboard.writeText = (text) => Promise.resolve(void Object.assign(window, { copiedText: text }));
    });
    await page.getByRole('button', { name: 'Copy details' }).click();
    await expect(page.getByText('Copied')).toBeVisible();
    const copied = await page.evaluate(() => (window as unknown as { copiedText: string }).copiedText);
    expect(copied).toContain('MQRC_NOT_AUTHORIZED (2035)\nCompletion code: 2\n');
    expect(copied).not.toContain('wrong-password');
    await page.screenshot({ path: 'test-results/copy-details.png' });
    await watchBrowser();
    await page.getByRole('link', { name: 'Connecting to z/OS' }).click();
    await expect.poll(opened).toEqual(['https://bgiot.github.io/mqexplorerplus2/user-guide/zos.html']);
  });

  test.describe('a lost connection (ARC-012, CON-063)', () => {
    /** Stands between the app and the queue manager. */
    let way: 'open' | 'silent' | 'closed';
    let port: number;
    let server: ReturnType<typeof createServer>;
    const sockets = new Set<Socket>();
    const silent = new Set<Socket>();
    test.beforeEach(async () => {
      way = 'open';
      server = createServer((socket) => {
        sockets.add(socket.on('error', () => undefined));
        if (way === 'closed') socket.destroy();
        if (way === 'silent') silent.add(socket);
        if (way !== 'open') return;
        const on = createConnection(1414, host);
        sockets.add(on.on('error', () => undefined));
        socket.pipe(on).pipe(socket);
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      ({ port } = server.address() as AddressInfo);
    });
    test.afterEach(() => {
      for (const socket of sockets) socket.destroy();
      sockets.clear();
      silent.clear();
      server.close();
    });

    async function connectHere(remember: boolean) {
      await page.getByLabel('Queue manager', { exact: true }).fill('QM1');
      await page.getByLabel('Host').fill('127.0.0.1');
      await page.getByLabel('Port').fill(String(port));
      await page.getByLabel('Channel').fill('DEV.ADMIN.SVRCONN');
      await page.getByLabel('User ID (optional)').fill('admin');
      await page.getByLabel('Password', { exact: true }).fill(adminPassword);
      if (remember) await page.getByLabel('Remember password').check();
      await page.getByRole('button', { name: 'Open' }).click();
      await expect(page.getByText('DEV.QUEUE.1', { exact: true })).toBeVisible({ timeout: 30_000 });
    }
    const bar = () => page.locator('.banner.lost').locator('visible=true');
    const button = (name: string) => bar().getByRole('button', { name, exact: true });
    const tab = (name: string) => page.getByRole('tab', { name, exact: true });

    test('reconnects all its tabs, which stay as they were', async () => {
      await connectHere(false);
      await page.getByLabel('Name contains').fill('DEV.QUEUE');
      await page.getByRole('table', { name: 'Queues' }).getByText('DEV.QUEUE.1', { exact: true }).dblclick();
      const list = page.locator('section.messages');
      const marker = randomUUID();
      await list.getByLabel('Text', { exact: true }).fill(marker);
      await list.getByRole('button', { name: 'Search from top' }).click();
      await expect(list.locator('.list-status .count')).toContainText('of 0 selected');

      expect(await signalWorkers('SIGTERM')).toBe(1);
      await expect(bar()).toContainText('The connection to QM1 was lost.');
      await expect(tab('DEV.QUEUE.1@QM1 (disconnected)')).toBeVisible();
      await tab('QM1 (disconnected)').click();
      await expect(page.getByRole('button', { name: 'Reload' })).toBeDisabled();
      await page.screenshot({ path: 'test-results/lost.png' });
      putMessages('DEV.QUEUE.1', [{ text: marker }]);

      // The password is not saved, so it is asked for: only that.
      const dialog = page.getByRole('dialog', { name: 'Reconnect to QM1' });
      const type = async (password: string) => {
        await dialog.getByLabel('Password', { exact: true }).fill(password);
        await dialog.getByRole('button', { name: 'Reconnect' }).click();
      };
      await button('Reconnect').click();
      await expect(dialog.getByLabel('Password', { exact: true })).toBeFocused();
      await expect(dialog).not.toContainText('it replaces the saved password');
      await dialog.getByRole('button', { name: 'Reconnect' }).click();
      await expect(dialog).toContainText('Enter the password');
      await type('not-the-password');
      await expect(dialog.getByRole('alert')).toContainText('(2035)', { timeout: 30_000 });
      await page.screenshot({ path: 'test-results/lost-password.png' });
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(bar()).toContainText('The connection to QM1 was lost.');

      // Nothing answers: only the user ends this.
      way = 'silent';
      await button('Reconnect').click();
      await type(adminPassword);
      await expect(bar()).toContainText('Connecting to QM1…');
      await button('Cancel').click();
      await expect(bar()).toHaveText('The connection to QM1 was lost.Reconnect');

      way = 'closed';
      await button('Reconnect').click();
      await type(adminPassword);
      await expect(bar()).toContainText(/The connection to QM1 was lost\. Connection failed: MQRC_\w+ \(2\d{3}\)/u, { timeout: 30_000 });
      await expect(button('Copy details')).toBeVisible();
      await page.screenshot({ path: 'test-results/lost-failed.png' });

      way = 'open';
      await button('Try again').click();
      await type(adminPassword);
      await expect(bar()).toHaveCount(0, { timeout: 30_000 });
      await expect(tab('QM1')).toBeVisible();
      await expect(page.getByLabel('Name contains')).toHaveValue('DEV.QUEUE');
      await expect(page.getByRole('button', { name: 'Reload' })).toBeEnabled();
      // The message list was read again, with the search it had.
      await tab('DEV.QUEUE.1@QM1').click();
      await expect(list.getByLabel('Text', { exact: true })).toHaveValue(marker);
      await expect(list.getByRole('table', { name: 'Messages' })).toContainText(marker);
      await expect(list.locator('.list-status .count')).toContainText('of 1 selected');
      // It is a connection like any other: it can be lost again, and closing the tabs ends it.
      expect(await signalWorkers('SIGTERM')).toBe(1);
      await expect(bar()).toContainText('was lost');
      await page.getByRole('button', { name: 'Close DEV.QUEUE.1@QM1' }).click();
      await page.getByRole('button', { name: 'Close QM1' }).click();
      await expect(page.getByRole('heading', { name: 'Open queue manager' })).toBeVisible();
    });

    test('lets the user open or close the queue manager while it reconnects', async () => {
      const startToReconnect = async () => {
        expect(await signalWorkers('SIGTERM')).toBe(1);
        way = 'silent';
        await button('Reconnect').click();
        const dialog = page.getByRole('dialog', { name: 'Reconnect to QM1' });
        await dialog.getByLabel('Password', { exact: true }).fill(adminPassword);
        await dialog.getByRole('button', { name: 'Reconnect' }).click();
        await expect(bar()).toContainText('Connecting to QM1…');
        await expect.poll(() => silent.size, { timeout: 30_000 }).toBeGreaterThan(0);
      };
      await connectHere(false);
      await startToReconnect();
      way = 'open';
      await tab('Start').click();
      await connectHere(false);
      await expect(tab('QM1')).toHaveCount(1);
      await expect(bar()).toHaveCount(0);
      // The attempt that is still waiting fails now, and must not take the connection away.
      const workers = () => signalWorkers('SIGCONT');
      expect(await workers()).toBe(2);
      for (const socket of silent) socket.destroy();
      silent.clear();
      await expect.poll(workers).toBe(1);
      await page.getByRole('button', { name: 'Reload' }).click();
      await expect(page.locator('.list-status .count').locator('visible=true')).toContainText(/of [1-9]/u);
      await expect(tab('QM1')).toBeVisible();
      await expect(bar()).toHaveCount(0);

      await startToReconnect();
      await page.getByRole('button', { name: 'Close QM1' }).click();
      await expect(page.getByRole('heading', { name: 'Open queue manager' })).toBeVisible();
      await expect.poll(workers).toBe(0);
      await expect(page.getByRole('alert')).toHaveCount(0);
    });

    test('asks for the password of the key repository too', async () => {
      const keys = process.env['MQX_E2E_TLS_DIR'];
      test.skip(!keys, 'needs a queue manager with TLS channels');
      if (!keys) return;
      await page.getByLabel('Queue manager', { exact: true }).fill('QM1');
      await page.getByLabel('Host').fill('127.0.0.1');
      await page.getByLabel('Port').fill(String(port));
      await page.getByLabel('Channel').fill('MQX.TLS');
      await page.getByLabel('User ID').fill('admin');
      await page.getByLabel('Password', { exact: true }).fill(adminPassword);
      await page.getByText('TLS and advanced options', { exact: false }).first().click();
      await page.getByLabel('Use TLS').check();
      await page.getByLabel('Key repository', { exact: true }).fill(join(keys, 'client.p12'));
      await page.getByLabel('Key repository password').fill('mqx-test');
      await page.locator('form').getByRole('button', { name: 'Open' }).click();
      await expect(page.getByText('DEV.QUEUE.1', { exact: true })).toBeVisible({ timeout: 30_000 });
      expect(await signalWorkers('SIGTERM')).toBe(1);

      await button('Reconnect').click();
      const dialog = page.getByRole('dialog', { name: 'Reconnect to QM1' });
      await dialog.getByLabel('Password', { exact: true }).fill(adminPassword);
      await dialog.getByLabel('Key repository password').fill('wrong');
      await dialog.getByRole('button', { name: 'Reconnect' }).click();
      await expect(bar()).toContainText('Connection failed: MQRC_', { timeout: 30_000 });
      await button('Try again').click();
      await dialog.getByLabel('Password', { exact: true }).fill(adminPassword);
      await dialog.getByLabel('Key repository password').fill('mqx-test');
      await page.screenshot({ path: 'test-results/lost-tls.png' });
      await dialog.getByRole('button', { name: 'Reconnect' }).click();
      await expect(bar()).toHaveCount(0, { timeout: 30_000 });
      await expect(tab('QM1')).toBeVisible();
    });

    test('forgets a password that is still being saved when its connection is removed (CON-034)', async () => {
      const { cannotSavePasswords } = await page.evaluate(() => window.mqx.getSettings());
      test.skip(cannotSavePasswords !== undefined, 'No place to save passwords here');
      // As slow as a person who has to answer a question of the system.
      await app.evaluate(({ safeStorage }) => {
        const { encryptStringAsync } = safeStorage;
        const gate = Promise.withResolvers<undefined>();
        Object.assign(globalThis, { allow: () => gate.resolve(undefined) });
        safeStorage.encryptStringAsync = async (text) => {
          await gate.promise;
          return encryptStringAsync.call(safeStorage, text);
        };
      });
      await connectHere(true); // does not wait for it
      await tab('Start').click();
      await expect(page.getByRole('button', { name: /^QM1/u })).toBeVisible();
      await page.getByRole('button', { name: 'Clear history' }).click();
      await expect(page.getByRole('button', { name: 'Clear history' })).toHaveCount(0);
      await app.evaluate(() => (globalThis as unknown as { allow: () => void }).allow());
      await expect.poll(() => (existsSync(join(userData, 'secrets.bin')) ? readFileSync(join(userData, 'secrets.bin'), 'utf8') : '')).toBe('{"version":1,"entries":{}}');
      expect((await page.evaluate(() => window.mqx.getSettings())).savedPasswords).toEqual([]);
    });

    test('can be cancelled while the system asks whether a saved password may be read (CON-010, CON-055)', async () => {
      const { cannotSavePasswords } = await page.evaluate(() => window.mqx.getSettings());
      test.skip(cannotSavePasswords !== undefined, 'No place to save passwords here');
      await connectHere(true);
      await expect.poll(() => page.evaluate(() => window.mqx.getSettings().then((s) => s.savedPasswords.length))).toBe(1);
      // A question of the system that nobody answers, such as to unlock the keyring.
      await app.evaluate(({ safeStorage }) => {
        const { decryptStringAsync } = safeStorage;
        Object.assign(globalThis, { answer: () => Object.assign(safeStorage, { decryptStringAsync }) });
        safeStorage.decryptStringAsync = () => new Promise(() => undefined);
      });
      expect(await signalWorkers('SIGTERM')).toBe(1);
      await button('Reconnect').click();
      await expect(bar()).toContainText('Connecting to QM1…');
      await button('Cancel').click();
      await expect(bar()).toContainText('The connection to QM1 was lost.');
      await expect(button('Reconnect')).toBeVisible();

      await tab('Start').click();
      await page.getByRole('button', { name: /^QM1/u }).click();
      const form = page.locator('form.connect');
      await form.getByRole('button', { name: 'Open' }).click();
      await form.getByRole('button', { name: 'Cancel' }).click();
      await expect(form.getByRole('button', { name: 'Open' })).toBeEnabled({ timeout: 2000 });
      // With a typed password nothing has to be read.
      await form.getByLabel('Password', { exact: true }).fill(adminPassword);
      await form.getByRole('button', { name: 'Open' }).click();
      await expect(tab('QM1')).toHaveAttribute('aria-selected', 'true', { timeout: 30_000 });
      await expect(bar()).toHaveCount(0);
      expect(await signalWorkers('SIGTERM')).toBe(1);
      await expect(bar()).toBeVisible();
      await tab('Start').click();
      await page.getByRole('button', { name: /^QM1/u }).click();
      // Once the question is answered, both work again.
      await app.evaluate(() => (globalThis as unknown as { answer: () => void }).answer());
      await form.getByRole('button', { name: 'Open' }).click();
      await expect(tab('QM1')).toHaveAttribute('aria-selected', 'true', { timeout: 30_000 });
      await expect(bar()).toHaveCount(0);
    });

    test('replaces a saved password that the queue manager refuses', async () => {
      const { cannotSavePasswords } = await page.evaluate(() => window.mqx.getSettings());
      test.skip(cannotSavePasswords !== undefined, 'No place to save passwords here');
      await connectHere(true);
      // As if the password was changed since it was saved. Also notes what is saved from now on.
      await app.evaluate(({ safeStorage }) => {
        const { decryptStringAsync, encryptStringAsync } = safeStorage;
        const saved: string[] = [];
        Object.assign(globalThis, { savedTexts: saved, restore: () => Object.assign(safeStorage, { decryptStringAsync }) });
        safeStorage.decryptStringAsync = () => Promise.resolve({ result: JSON.stringify({ password: 'the-old-one' }), shouldReEncrypt: false });
        safeStorage.encryptStringAsync = (text) => {
          saved.push(text);
          return encryptStringAsync.call(safeStorage, text);
        };
      });
      const savedTexts = () => app.evaluate(() => (globalThis as unknown as { savedTexts: string[] }).savedTexts);
      expect(await signalWorkers('SIGTERM')).toBe(1);
      await button('Reconnect').click();
      const dialog = page.getByRole('dialog', { name: 'Reconnect to QM1' });
      await expect(dialog.getByRole('alert')).toContainText('(2035)', { timeout: 30_000 });
      await expect(dialog).toContainText('it replaces the saved password');
      await page.screenshot({ path: 'test-results/lost-refused.png' });
      // One that does not work is not saved.
      await dialog.getByLabel('Password', { exact: true }).fill('not-the-password');
      await dialog.getByRole('button', { name: 'Reconnect' }).click();
      await expect(dialog.getByLabel('Password', { exact: true })).toHaveValue('', { timeout: 30_000 });
      await expect(dialog.getByRole('alert')).toContainText('(2035)');
      expect(await savedTexts()).toEqual([]);
      await dialog.getByLabel('Password', { exact: true }).fill(adminPassword);
      await dialog.getByRole('button', { name: 'Reconnect' }).click();
      await expect(bar()).toHaveCount(0, { timeout: 30_000 });
      await expect.poll(savedTexts).toEqual([JSON.stringify({ password: adminPassword })]);
      // The next time it asks nothing.
      await app.evaluate(() => (globalThis as unknown as { restore: () => void }).restore());
      expect(await signalWorkers('SIGTERM')).toBe(1);
      await button('Reconnect').click();
      await expect(bar()).toHaveCount(0, { timeout: 30_000 });
      await expect(dialog).toHaveCount(0);
      await expect(tab('QM1')).toBeVisible();
    });

    test('uses a saved password, and opening the queue manager again repairs its tabs too', async () => {
      const { cannotSavePasswords } = await page.evaluate(() => window.mqx.getSettings());
      test.skip(cannotSavePasswords !== undefined, 'No place to save passwords here');
      await connectHere(true);
      expect(await signalWorkers('SIGTERM')).toBe(1);
      await button('Reconnect').click();
      await expect(bar()).toHaveCount(0, { timeout: 30_000 });
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(tab('QM1')).toBeVisible();

      expect(await signalWorkers('SIGTERM')).toBe(1);
      await expect(tab('QM1 (disconnected)')).toBeVisible();
      await tab('Start').click();
      await page.locator('.recent').getByRole('button', { name: /QM1/u }).first().click();
      await page.getByRole('button', { name: 'Open', exact: true }).click();
      await expect(tab('QM1')).toHaveAttribute('aria-selected', 'true', { timeout: 30_000 }); // the same tab
      await expect(bar()).toHaveCount(0);
      await page.getByRole('button', { name: 'Reload' }).click();
      await expect(page.getByText('DEV.QUEUE.1', { exact: true })).toBeVisible();
    });
  });
});
