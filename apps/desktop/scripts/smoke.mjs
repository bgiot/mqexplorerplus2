/* global window -- in the functions that run in the page */
/**
 * Starts a packaged or installed app and checks that it works (NFR-041):
 *
 *   node scripts/smoke.mjs <path of the executable>
 *
 * With MQX_E2E_HOST set (and MQX_E2E_ADMIN_PASSWORD), it also connects to that queue manager and lists its queues.
 * The fuses of a packaged app keep out Playwright's usual way in, so this goes through the debugging port of the page.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const [executable] = process.argv.slice(2);
if (!executable) throw new Error('Usage: node scripts/smoke.mjs <path of the executable>');
const { vrmf, packages } = JSON.parse(readFileSync(join(import.meta.dirname, '../../../mq-client.json'), 'utf8'));
const shipsClient = `${process.platform}-x64` in packages;
const host = process.env.MQX_E2E_HOST;

const userData = mkdtempSync(join(tmpdir(), 'mqx-smoke-'));
const app = spawn(executable, [`--user-data-dir=${userData}`, '--remote-debugging-port=0', '--use-mock-keychain'], {
  env: { ...process.env, MQX_BACKGROUND: '1', MQX_VERSIONS_URL: 'http://127.0.0.1:9/versions.json' }, // not the real website
  stdio: ['ignore', 'inherit', 'pipe'],
});

const check = (condition, text) => {
  if (!condition) throw new Error(`Failed: ${text}`);
  console.log(`ok  ${text}`);
};

let failed = false;
try {
  const endpoint = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`The app did not start in time\n${output}`)), 60_000);
    app.stderr.on('data', (d) => {
      output += d;
      const found = /DevTools listening on (ws:\S+)/u.exec(output);
      if (!found) return;
      clearTimeout(timer);
      resolve(found[1]);
    });
    app.on('error', reject);
    app.on('exit', (code) => reject(new Error(`The app stopped (exit code ${code})\n${output}`)));
  });
  const browser = await chromium.connectOverCDP(endpoint);
  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? (await context.waitForEvent('page'));
  await page.getByRole('heading', { name: 'Open queue manager' }).waitFor({ timeout: 30_000 });
  check(true, 'the app starts');

  const status = await page.evaluate(() => window.mqx.getStatus());
  console.log(`    version ${status.version}, MQ client ${JSON.stringify(status.remoteClient)}`);
  if (shipsClient) check(status.remoteClient?.source === 'bundled' && status.remoteClient.version === vrmf, `it uses the bundled MQ client ${vrmf}`);

  if (host) {
    const result = await page.evaluate(
      async ([mqHost, password]) => {
        const params = { kind: 'remote', queueManager: 'QM1', host: mqHost, port: 1414, channel: 'DEV.ADMIN.SVRCONN', userId: 'admin', password };
        const opened = await window.mqx.openQueueManager({ params, filter: { kind: 'prefix', prefix: 'DEV.' }, target: 'queueManager' });
        if (!opened.ok) return opened;
        const queues = await window.mqx.listObjects(opened.value.connectionId, 'queues');
        await window.mqx.closeQueueManager(opened.value.connectionId); // else the app asks before it quits
        return queues;
      },
      [host, process.env.MQX_E2E_ADMIN_PASSWORD ?? ''],
    );
    check(result.ok && result.value.includes('DEV.QUEUE.1'), `it connects and lists queues${result.ok ? '' : `: ${JSON.stringify(result.error)}`}`);
  }
} catch (e) {
  failed = true;
  console.error(e instanceof Error ? e.message : e);
} finally {
  app.removeAllListeners('exit');
  const gone = app.exitCode !== null || app.signalCode !== null || app.pid === undefined ? Promise.resolve() : new Promise((resolve) => app.on('exit', resolve));
  app.kill();
  const timer = setTimeout(() => app.kill('SIGKILL'), 10_000);
  await gone;
  clearTimeout(timer);
  try {
    rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  } catch {
    // Windows may still hold a file; it is in the temporary folder.
  }
}
process.exit(failed ? 1 : 0);
