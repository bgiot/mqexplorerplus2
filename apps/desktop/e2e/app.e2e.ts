import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
    'chooseMqClientFolder',
    'clearRecentConnections',
    'closeQueueManager',
    'describeObjects',
    'getSettings',
    'getStatus',
    'listObjects',
    'onConnectionLost',
    'onMenuCommand',
    'onSettingsChanged',
    'openQueueManager',
    'saveSettings',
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
  await expect(page.getByLabel('Queue manager')).toHaveValue('QMA');
  await expect(page.getByRole('textbox', { name: 'Name prefix' })).toHaveValue('APP.');
  await expect(page.getByLabel('Password')).toBeFocused();
  // Without one it connects at once; port 1 refuses, so the form opens with the reason (or no MQ client is there).
  await menu('File', 'Recent Connections', 'QMB');
  await expect(page.getByLabel('Queue manager')).toHaveValue('QMB', { timeout: 60_000 });
  await expect(page.locator('form').getByRole('alert')).toBeVisible();
  await menu('File', 'Recent Connections', 'Clear History');
  await expect(page.getByText('Recent connections')).toHaveCount(0);
});

test('rejects invalid input in main, whatever the page sends (ARC-030)', async () => {
  const result = await page.evaluate(() =>
    window.mqx.openQueueManager({ params: { kind: 'remote', queueManager: 'QM1', host: '', port: 0, channel: '' }, filter: { kind: 'prefix', prefix: '' } }),
  );
  expect(result).toMatchObject({ ok: false, error: { message: 'Invalid request' } });
});

test.describe('against the developer queue manager', () => {
  test.skip(!host, 'MQX_E2E_HOST not set');

  async function connect(password: string) {
    await page.getByLabel('Queue manager').fill('QM1');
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
