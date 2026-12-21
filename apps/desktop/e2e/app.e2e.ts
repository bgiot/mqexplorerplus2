import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { join } from 'node:path';

const appDir = join(__dirname, '..');
const host = process.env['MQX_E2E_HOST'];
const adminPassword = process.env['MQX_E2E_ADMIN_PASSWORD'] ?? '';

let app: ElectronApplication;
let page: Page;

test.beforeEach(async () => {
  // colorScheme: null keeps Playwright from forcing a light scheme, so the app's own theme switch is tested.
  app = await electron.launch({ args: [appDir], colorScheme: null, env: { ...process.env, ELECTRON_RENDERER_URL: '' } });
  page = await app.firstWindow();
  // The window is created hidden and shown on ready-to-show; screenshots fail until it is visible.
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() ?? false), { timeout: 30_000 })
    .toBe(true);
});

test.afterEach(async () => {
  await app.close();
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
  expect(probe.api).toEqual(['closeQueueManager', 'getStatus', 'getTheme', 'listObjects', 'onConnectionLost', 'openQueueManager', 'setTheme']);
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
  expect(await page.evaluate(() => window.mqx.setTheme('purple' as 'dark'))).toMatchObject({ ok: false });
  await theme.selectOption('system');
  expect(await page.evaluate(() => window.mqx.getTheme())).toBe('system');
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
    await expect(page.getByText('SYSTEM.DEFAULT.LISTENER.TCP', { exact: true })).toBeVisible();
    await page.screenshot({ path: 'test-results/connected.png' });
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
