#!/usr/bin/env node
// Downloads the pinned Node.js that runs mqx in the packages (ARC-047) and unpacks just the program and its licence
// into apps/desktop/resources/node/<platform>-<arch>/.
//
// Usage: node scripts/fetch-node.mjs [win32-x64|linux-x64|darwin-arm64 ...]; default: the current platform.
// Downloads are cached in .node-cache/. A file that does not have the sha256 of node-runtime.json is refused.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const { version, packages } = JSON.parse(readFileSync(join(root, 'node-runtime.json'), 'utf8'));
const targets = process.argv.slice(2);
if (targets.length === 0) targets.push(`${process.platform}-${process.arch}`);
const cache = join(root, '.node-cache');
mkdirSync(cache, { recursive: true });

for (const target of targets) {
  const pkg = packages[target];
  if (!pkg) throw new Error(`Unknown target ${target}. Known: ${Object.keys(packages).join(', ')}`);

  const archive = join(cache, pkg.file);
  if (!existsSync(archive)) {
    const url = `https://nodejs.org/dist/v${version}/${pkg.file}`;
    console.log(`Downloading ${url}`);
    const answer = await fetch(url);
    if (!answer.ok) throw new Error(`Download failed: HTTP ${answer.status} for ${url}`);
    writeFileSync(`${archive}.part`, Buffer.from(await answer.arrayBuffer()));
    renameSync(`${archive}.part`, archive);
  }
  const actual = createHash('sha256').update(readFileSync(archive)).digest('hex');
  if (actual !== pkg.sha256) {
    rmSync(archive);
    throw new Error(`sha256 mismatch for ${pkg.file}: expected ${pkg.sha256}, got ${actual}`);
  }

  const folder = pkg.file.replace(/\.(zip|tar\.\w+)$/u, '');
  const program = target.startsWith('win32') ? 'node.exe' : 'bin/node';
  const members = [`${folder}/${program}`, `${folder}/LICENSE`];
  const unpacked = join(cache, 'unpacked');
  rmSync(unpacked, { recursive: true, force: true });
  mkdirSync(unpacked);
  // GNU tar does not read zip files; the tar of Windows and macOS does.
  if (pkg.file.endsWith('.zip') && process.platform === 'linux') execFileSync('unzip', ['-q', archive, ...members, '-d', unpacked], { stdio: 'inherit' });
  else execFileSync('tar', ['-xf', archive, '-C', unpacked, ...members], { stdio: 'inherit' });

  const destination = join(root, 'apps/desktop/resources/node', target);
  rmSync(destination, { recursive: true, force: true });
  mkdirSync(destination, { recursive: true });
  cpSync(join(unpacked, folder, program), join(destination, target.startsWith('win32') ? 'node.exe' : 'node'));
  cpSync(join(unpacked, folder, 'LICENSE'), join(destination, 'LICENSE'));
  writeFileSync(join(destination, 'version.json'), JSON.stringify({ version, sha256: actual }));
  rmSync(unpacked, { recursive: true });
  console.log(`Node.js ${version} ready in ${destination}`);
}
