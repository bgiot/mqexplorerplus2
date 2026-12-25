/**
 * Checks the mqx of a package (NFR-041):
 *
 *   node scripts/smoke-cli.mjs <path of the command mqx>
 *
 * With MQX_E2E_HOST set (and MQX_E2E_ADMIN_PASSWORD), it also lists the queues of that queue manager.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [command] = process.argv.slice(2);
if (!command) throw new Error('Usage: node scripts/smoke-cli.mjs <path of the command mqx>');
const { version } = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8'));
const host = process.env.MQX_E2E_HOST;

function mqx(...args) {
  const options = { encoding: 'utf8', timeout: 60_000 };
  // Only cmd.exe runs a .cmd file. None of the arguments here has characters that mean something to it.
  if (process.platform === 'win32') return spawnSync('cmd.exe', ['/d', '/s', '/c', `""${command}" ${args.join(' ')}"`], { ...options, windowsVerbatimArguments: true });
  return spawnSync(command, args, options);
}

function check(result, condition, text) {
  if (!condition) {
    console.error(`Failed: ${text}\n`, result);
    process.exit(1);
  }
  console.log(`ok  ${text}`);
}

const shown = mqx('--version');
check(shown, shown.status === 0 && shown.stdout.trim() === version, `mqx ${version} starts`);

// Nothing listens on this port. This reason comes from the MQ client, so that was found and loaded.
const refused = mqx('qm', 'show', '--qm', 'QM1', '--host', '127.0.0.1', '--port', '1', '--channel', 'NONE', '--json');
check(refused, refused.status === 5 && refused.stderr.includes('"reasonCode":2538'), 'it uses the MQ client');

if (host) {
  const queues = mqx('queues', 'list', '--prefix', 'DEV.', '--qm', 'QM1', '--host', host, '--channel', 'DEV.ADMIN.SVRCONN', '--user', 'admin', '--password', process.env.MQX_E2E_ADMIN_PASSWORD ?? '', '--json');
  check(queues, queues.status === 0 && JSON.parse(queues.stdout).some((q) => q.name === 'DEV.QUEUE.1'), 'it connects and lists queues');
}
