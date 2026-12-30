/**
 * Runs electron-vite. On macOS the menu bar and the Dock take the name and icon from the app bundle, which is
 * "Electron" while developing. So this uses a copy of that bundle with our own name and icon.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { localNetworkText, setProgramId } from './mac-info.mjs';

const root = join(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const { productName } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

function namedBundle() {
  const electron = require('electron'); // …/Electron.app/Contents/MacOS/Electron
  const source = join(electron, '../../..');
  const { version } = JSON.parse(readFileSync(require.resolve('electron/package.json'), 'utf8'));
  const icon = join(root, 'build/icon.icns');
  const folder = join(root, 'node_modules/.cache/mqx');
  const bundle = join(folder, `${productName}.app`);
  const executable = join(bundle, 'Contents/MacOS/Electron');
  const stamp = join(folder, 'made-from');
  const madeFrom = [version, productName, statSync(icon).mtimeMs, statSync(import.meta.filename).mtimeMs, statSync(join(import.meta.dirname, 'mac-info.mjs')).mtimeMs].join('\n');
  if (existsSync(executable) && existsSync(stamp) && readFileSync(stamp, 'utf8') === madeFrom) return executable;

  rmSync(bundle, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  execFileSync('cp', ['-cR', source, bundle]); // -c shares the disk space with the original
  const plist = join(bundle, 'Contents/Info.plist');
  const appId = 'be.dotconsulting.mqexplorerplus2.dev';
  for (const [key, value] of [['CFBundleName', productName], ['CFBundleDisplayName', productName], ['CFBundleIdentifier', appId], ['CFBundleIconFile', 'mqx.icns'], ['NSLocalNetworkUsageDescription', localNetworkText]]) {
    execFileSync('plutil', ['-replace', key, '-string', value, plist]);
  }
  execFileSync('cp', [icon, join(bundle, 'Contents/Resources/mqx.icns')]);
  setProgramId(executable, `${appId} ${version}`);
  execFileSync('codesign', ['--force', '--sign', '-', bundle], { stdio: 'pipe' }); // the change broke the signature
  writeFileSync(stamp, madeFrom);
  return executable;
}

const env = { ...process.env };
if (process.platform === 'darwin' && !env.ELECTRON_EXEC_PATH) {
  try {
    env.ELECTRON_EXEC_PATH = namedBundle();
  } catch (e) {
    console.warn('Running as "Electron":', e instanceof Error ? e.message : e);
  }
}
// Debugging the main process: let a debugger attach to the MQ worker too (see docs/development.md).
if (process.argv.some((a) => a.startsWith('--inspect'))) env.MQX_INSPECT_WORKER ??= '9230';
const cli = join(dirname(require.resolve('electron-vite/package.json')), 'bin/electron-vite.js');
const child = spawn(process.execPath, [cli, ...process.argv.slice(2)], { cwd: root, env, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code) => process.exit(code ?? 1));
