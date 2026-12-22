import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const appDir = join(__dirname, '..');
const host = process.env['MQX_E2E_HOST'];
const adminPassword = process.env['MQX_E2E_ADMIN_PASSWORD'] ?? '';

let app: ElectronApplication;
let page: Page;
let userData: string;

async function start() {
  // Own user data folder: tests never touch the settings of the person running them.
  // colorScheme: null keeps Playwright from forcing a light scheme, so the app's own theme switch is tested.
  app = await electron.launch({
    args: [appDir, `--user-data-dir=${userData}`],
    colorScheme: null,
    env: { ...process.env, ELECTRON_RENDERER_URL: '' },
  });
  page = await app.firstWindow();
  // The window is created hidden and shown on ready-to-show; screenshots fail until it is visible.
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() ?? false), { timeout: 30_000 })
    .toBe(true);
}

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

interface TestMessage {
  text?: string;
  base64?: string;
  format?: string;
  ccsid?: number;
  priority?: number;
}

function putMessages(queue: string, messages: TestMessage[]) {
  const bundled = join(appDir, 'resources/mq-client/linux-x64/lib64');
  const lib = existsSync(bundled) && process.platform === 'linux' ? bundled : '/opt/mqm/lib64';
  execFileSync(process.execPath, [join(__dirname, 'put-messages.mjs')], {
    input: JSON.stringify({ queue, messages }),
    env: { ...process.env, MQIJS_PREFER_INSTALLED_LIBRARY: '1', LD_LIBRARY_PATH: lib, DYLD_LIBRARY_PATH: lib },
  });
}

test.beforeEach(async () => {
  userData = mkdtempSync(join(tmpdir(), 'mqx-e2e-'));
  await start();
});

test.afterEach(async () => {
  await app.close();
  rmSync(userData, { recursive: true, force: true });
});

test('starts with the security baseline and reports the MQ client state (ARC-014, ARC-021)', async () => {
  await expect(page.getByText('MQ Explorer Plus').first()).toBeVisible();
  await expect(page.getByText(/IBM MQ client/u).first()).toBeVisible();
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
    'chooseMqClientFolder',
    'chooseTextFile',
    'clearRecentConnections',
    'closeQueueManager',
    'deleteMessages',
    'describeObjects',
    'exportMessages',
    'findQueues',
    'finishExport',
    'forwardMessages',
    'getSettings',
    'getStatus',
    'listObjects',
    'matchTexts',
    'onConnectionLost',
    'onMenuCommand',
    'onSettingsChanged',
    'openQueueManager',
    'putMessages',
    'readMessage',
    'rememberQueue',
    'saveSettings',
    'startBrowse',
    'startExport',
    'stopBrowse',
  ]);
  await page.screenshot({ path: 'test-results/welcome.png' });
});

test('switches between light, dark and system themes (SET-002)', async () => {
  const theme = page.getByLabel('Theme');
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await theme.selectOption('dark');
  await expect.poll(() => page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(true);
  expect(await background()).toBe('rgb(21, 24, 30)');
  await page.screenshot({ path: 'test-results/dark.png' });
  await theme.selectOption('light');
  await expect.poll(() => page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(false);
  expect(await background()).toBe('rgb(246, 247, 249)');
  // Invalid values never reach nativeTheme.
  expect(await page.evaluate(() => window.mqx.getSettings().then(({ settings }) => window.mqx.saveSettings({ ...settings, theme: 'purple' as 'dark' })))).toMatchObject({ ok: false });
  await theme.selectOption('system');
  await expect.poll(() => page.evaluate(() => window.mqx.getSettings().then((s) => s.settings.theme))).toBe('system');
});

test('saves settings, applies them at once and keeps them (SET-001, SET-010)', async () => {
  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  const save = dialog.getByRole('button', { name: 'Save' });
  await dialog.getByLabel('Default port').fill('99999');
  await expect(dialog.getByText('Enter a whole number from 1 to 65535')).toBeVisible();
  await expect(save).toBeDisabled();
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
  await start();
  await expect(page.getByRole('alert').filter({ hasText: 'settings.corrupt-' })).toBeVisible();
  await expect(page.getByLabel('Port')).toHaveValue('1414');
});

test('opens a recent connection from the list and the menu (CON-032)', async () => {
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
  await expect(page.getByLabel('Password')).toBeFocused();
  // Without one it connects at once; port 1 refuses, so the form opens with the reason (or no MQ client is there).
  await menu('File', 'Recent Connections', 'QMB');
  await expect(page.getByLabel('Queue manager', { exact: true })).toHaveValue('QMB', { timeout: 60_000 });
  await expect(page.locator('form').getByRole('alert')).toBeVisible();
  await menu('File', 'Recent Connections', 'Clear History');
  await expect(page.getByText('Recent connections')).toHaveCount(0);
});

test('rejects invalid input in main, whatever the page sends (ARC-030)', async () => {
  const result = await page.evaluate(() =>
    window.mqx.openQueueManager({ params: { kind: 'remote', queueManager: 'QM1', host: '', port: 0, channel: '' }, filter: { kind: 'prefix', prefix: '' }, target: 'queueManager' }),
  );
  expect(result).toMatchObject({ ok: false, error: { message: 'Invalid request' } });
});

test.describe('against the developer queue manager', () => {
  test.skip(!host, 'MQX_E2E_HOST not set');

  async function connect(password: string) {
    await page.getByLabel('Queue manager', { exact: true }).fill('QM1');
    await page.getByLabel('Host').fill(host ?? '');
    await page.getByLabel('Channel').fill('DEV.ADMIN.SVRCONN');
    await page.getByLabel('User ID (optional)').fill('admin');
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Open' }).click();
  }

  test('connects through an MQ worker and lists objects (M0 exit criterion)', async () => {
    await connect(adminPassword);
    await expect(page.getByRole('heading', { name: 'QM1' })).toBeVisible();
    await expect(page.getByText('DEV.QUEUE.1', { exact: true })).toBeVisible();
    await expect(page.getByText(`QM1 (admin@${host}:1414/DEV.ADMIN.SVRCONN)`)).toBeVisible();
    await page.getByRole('tab', { name: 'Channels' }).click();
    await expect(page.getByText('DEV.APP.SVRCONN', { exact: true })).toBeVisible();
    await page.getByRole('tab', { name: 'Listeners' }).click();
    await page.getByLabel('System objects').locator('visible=true').check(); // the container has only SYSTEM.* listeners
    await expect(page.getByText('SYSTEM.DEFAULT.LISTENER.TCP', { exact: true })).toBeVisible();
    await page.screenshot({ path: 'test-results/connected.png' });
  });

  test('shows details, filters, sorts and refreshes the queue list (spec 04 §1-2)', async () => {
    await connect(adminPassword);
    const grid = page.getByRole('table', { name: 'Queues' });
    const row = (name: string) => grid.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });
    await expect(row('DEV.QUEUE.1')).toContainText('Local');
    await expect(row('DEV.QUEUE.1')).toContainText('5000');
    await expect(page.getByRole('status').locator('visible=true')).toContainText('Updated');

    // EXP-007: system objects only on request.
    await expect(grid.getByText(/^SYSTEM\./u)).toHaveCount(0);
    await page.getByLabel('System objects').check();
    await page.getByLabel('Name contains').fill('system.default');
    await expect(row('SYSTEM.DEFAULT.ALIAS.QUEUE')).toContainText('Alias');
    await page.getByLabel('Type', { exact: true }).selectOption('remote');
    await expect(grid.getByRole('row')).toHaveCount(2); // header and SYSTEM.DEFAULT.REMOTE.QUEUE
    await page.getByLabel('Type', { exact: true }).selectOption('any');
    await page.getByLabel('Name contains').fill('');
    await page.getByRole('button', { name: 'Depth', exact: true }).click();
    await page.getByRole('button', { name: /^Depth/u }).click();
    await expect(grid.getByRole('columnheader', { name: /^Depth/u })).toHaveAttribute('aria-sort', 'descending');
    await page.screenshot({ path: 'test-results/queues.png' });

    // The tab keeps its filters while another one shows; F5 refreshes the visible tab.
    await page.getByLabel('Name contains').fill('DEV.QUEUE.1');
    await page.getByRole('tab', { name: 'Channels' }).click();
    await expect(page.getByRole('table', { name: 'Channels' }).getByRole('row').filter({ hasText: 'DEV.ADMIN.SVRCONN' })).toContainText('Running');
    await page.screenshot({ path: 'test-results/channels.png' });
    await page.getByRole('tab', { name: 'Queues' }).click();
    await expect(grid.getByRole('row')).toHaveCount(2);
    await page.keyboard.press('F5');
    await expect(row('DEV.QUEUE.1')).toBeVisible();
  });

  test('remembers the connection, selects rows and refreshes by itself (CON-030, EXP-004, EXP-010)', async () => {
    await page.evaluate(() => window.mqx.getSettings().then(({ settings }) => window.mqx.saveSettings({ ...settings, autoRefreshInterval: 2 })));
    await connect(adminPassword);
    const status = page.getByRole('status');
    await page.getByLabel('Name contains').fill('DEV.QUEUE.');
    await expect(status).toContainText('3 of');
    await page.getByLabel('Select DEV.QUEUE.1').check();
    await expect(status).toContainText('1 selected');
    await page.getByRole('button', { name: 'Invert' }).click();
    await expect(status).toContainText('2 selected');
    await expect(page.getByLabel('Select DEV.QUEUE.1')).not.toBeChecked();
    await page.getByLabel('Select all shown').check();
    await expect(status).toContainText('3 selected');
    // Rows hidden by a filter do not count as selected.
    await page.getByLabel('Name contains').fill('DEV.QUEUE.2');
    await expect(status).toContainText('1 selected');

    // The timer refreshes, and waits while a dialog is open (EXP-011).
    const updated = () => status.getByText(/^Updated/u).textContent();
    await page.getByLabel('Auto refresh').check();
    await expect(status).toContainText('next in');
    const before = await updated();
    await expect.poll(updated, { timeout: 10_000 }).not.toBe(before);
    await page.screenshot({ path: 'test-results/auto-refresh.png' });
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(status).not.toContainText('next in');
    await page.keyboard.press('Escape');
    await expect(status).toContainText('next in');

    await page.getByRole('tab', { name: 'Welcome' }).click();
    await expect(page.getByRole('button', { name: /^QM1/u })).toContainText(`admin@${host}:1414/DEV.ADMIN.SVRCONN`);
    await page.screenshot({ path: 'test-results/recent.png' });
    expect(readFileSync(join(userData, 'settings.json'), 'utf8')).not.toContain(adminPassword);
  });

  test('browses, searches and shows messages (spec 05 §3-4)', async () => {
    const marker = randomUUID();
    putMessages('DEV.QUEUE.1', [
      { text: `<order id="7"><!-- ${marker} --><item>Chair &amp; table</item></order>`, priority: 6 },
      { text: JSON.stringify({ marker, lines: [1, 2, 3], ok: true }) },
      { base64: Buffer.from([0xc8, 0x89, 0x40, ...Buffer.from(marker).map((b) => (b === 45 ? 0x60 : b <= 57 ? b - 48 + 0xf0 : b - 97 + 0x81))]).toString('base64'), ccsid: 500 },
    ]);
    await connect(adminPassword);
    await page.getByRole('table', { name: 'Queues' }).getByText('DEV.QUEUE.1', { exact: true }).dblclick();
    await expect(page.getByRole('tab', { name: 'DEV.QUEUE.1@QM1' })).toHaveAttribute('aria-selected', 'true');

    const list = page.locator('section.messages');
    const grid = list.getByRole('table', { name: 'Messages' });
    const status = list.locator('.list-status');
    await expect(status).toContainText('Updated');
    await list.getByLabel('Text', { exact: true }).fill(marker.toUpperCase());
    await list.getByLabel('Text', { exact: true }).press('Enter');
    await expect(status).toContainText('3 listed'); // EBCDIC text is found as well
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
    await expect(status).toContainText('1 listed');
    await list.getByRole('button', { name: 'Continue' }).click();
    await expect(status).toContainText('2 listed');
    await list.getByLabel('Text', { exact: true }).fill('(');
    await expect(list.getByText('not a valid regular expression')).toBeVisible();

    // The message list keeps the connection when the queue manager tab closes.
    await page.getByRole('button', { name: 'Close QM1', exact: true }).click();
    await list.getByLabel('Text', { exact: true }).fill(marker);
    await list.getByLabel('Limit').fill('500');
    await page.keyboard.press('F5');
    await expect(status).toContainText('3 listed');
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
    await expect(status).toContainText('Updated');
    await search(marker, 'Search from top');
    await expect(status).toContainText('0 listed');

    // Put one message, refused first: the text does not fit in the code page.
    await list.getByRole('button', { name: 'Put message…' }).click();
    const put = page.getByRole('dialog', { name: 'Put message to DEV.QUEUE.1' });
    await expect(put.getByLabel('Priority')).toHaveValue('5');
    await expect(put.getByLabel('CCSID')).toHaveValue(/^\d+$/u);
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
    await expect(status).toContainText('3 listed'); // the list refreshes by itself

    // Search in what is loaded, and back (MSG-023).
    await search(`${marker} ("two"|10)`, 'Search loaded');
    await expect(status).toContainText('2 of 3 loaded messages');
    await status.getByRole('button', { name: 'Show all' }).click();
    await expect(status).toContainText('3 listed');

    // Export without a selection takes the whole list.
    await list.getByRole('button', { name: 'Export…' }).click();
    const csv = page.getByRole('dialog', { name: 'CSV export' });
    await csv.getByLabel('Include hex data').check();
    await csv.getByRole('button', { name: 'Choose file and export…' }).click();
    await expect(csv.getByRole('status')).toHaveText("File 'out.csv' generated.");
    await page.screenshot({ path: 'test-results/export.png' });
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
    await forward.getByLabel('Queue', { exact: true }).fill('DEV.QUEUE.1');
    await expect(forward.getByRole('button', { name: 'Forward' })).toBeDisabled();
    await forward.getByLabel('Queue', { exact: true }).fill('DEV.QUEUE.3');
    await forward.getByRole('button', { name: 'Forward' }).click();
    await expect(forward).toHaveCount(0);
    await search(marker, 'Search from top');
    await expect(status).toContainText('2 listed');

    const removeAll = async (count: number) => {
      const view = page.locator('section.messages').locator('visible=true');
      await view.getByLabel('Text', { exact: true }).fill(marker);
      await view.getByRole('button', { name: 'Search from top' }).click();
      await expect(view.locator('.list-status')).toContainText(`${count} listed`);
      // Only this test's messages: others may use the queue.
      for (const row of await view.getByRole('row').filter({ hasText: marker }).all()) await row.getByRole('checkbox').check();
      await view.getByRole('button', { name: 'Delete…' }).click();
      const confirm = page.getByRole('dialog', { name: 'Delete messages' });
      await expect(confirm).toContainText(`You are going to delete ${count} message(s)`);
      await expect(confirm.getByRole('button', { name: 'No' })).toBeFocused();
      await page.screenshot({ path: 'test-results/delete.png' });
      await confirm.getByRole('button', { name: 'Yes' }).click();
      await expect(confirm).toHaveCount(0);
      await expect(view.locator('.list-status')).toContainText('0 listed');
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

  test('shows the MQ reason when the password is wrong (CON-010)', async () => {
    await connect('wrong-password');
    await expect(page.getByRole('alert')).toContainText('MQRC_NOT_AUTHORIZED (2035)');
  });

  test('reports a crashed MQ worker as a lost connection (ARC-012)', async () => {
    await connect(adminPassword);
    await expect(page.getByText('DEV.QUEUE.1', { exact: true })).toBeVisible();
    // Kill every utility process (the MQ worker) from the main process.
    // Electron reports the utilityProcess serviceName option as the metric's `name`.
    const killed = await app.evaluate(({ app: electronApp }) => {
      const workers = electronApp.getAppMetrics().filter((m) => m.type === 'Utility' && m.name?.startsWith('MQ worker'));
      for (const m of workers) process.kill(m.pid);
      return workers.length;
    });
    expect(killed).toBe(1);
    await expect(page.getByText('Connection lost.', { exact: false })).toBeVisible();
    await expect(page.getByText('MQ Explorer Plus').first()).toBeVisible(); // the app itself keeps running
  });
});
