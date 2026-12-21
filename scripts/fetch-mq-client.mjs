#!/usr/bin/env node
// Downloads and unpacks the pinned IBM MQ C redistributable client (ARC-041, ARC-045)
// into apps/desktop/resources/mq-client/<platform>-<arch>/, where the app looks for it.
//
// Usage: node scripts/fetch-mq-client.mjs [linux-x64|win32-x64 ...] [--trust-new-hash]
// With no target, fetches the client for the current platform (nothing on macOS: ARC-044).
// Downloads are cached in .mq-cache/. A package whose sha256 is not pinned yet is refused
// unless --trust-new-hash is given; the computed hash is printed so it can be pinned in mq-client.json.
// MQIJS_LOCAL_URL overrides the download site, as for the ibmmq package.

import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(readFileSync(join(root, 'mq-client.json'), 'utf8'));
const args = process.argv.slice(2);
const trustNewHash = args.includes('--trust-new-hash');
let targets = args.filter((a) => !a.startsWith('--'));
if (targets.length === 0) {
  const current = `${process.platform}-${process.arch}`;
  if (!(current in config.packages)) {
    console.log(`No bundled IBM MQ client for ${current} (see ARC-044): nothing to fetch.`);
    process.exit(0);
  }
  targets = [current];
}

async function sha256(file) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

async function download(url, file) {
  console.log(`Downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Download failed: HTTP ${res.status} for ${url}`);
  const partial = `${file}.part`;
  await pipeline(Readable.fromWeb(res.body), createWriteStream(partial));
  renameSync(partial, file);
}

function extract(archive, dest) {
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  if (archive.endsWith('.zip')) {
    // bsdtar (Windows 10+, macOS) reads zip files; GNU tar does not.
    if (process.platform === 'linux') execFileSync('unzip', ['-q', archive, '-d', dest], { stdio: 'inherit' });
    else execFileSync('tar', ['-xf', archive, '-C', dest], { stdio: 'inherit' });
  } else {
    execFileSync('tar', ['-xzf', archive, '-C', dest], { stdio: 'inherit' });
  }
}

const cacheDir = join(root, '.mq-cache');
mkdirSync(cacheDir, { recursive: true });

for (const target of targets) {
  const pkg = config.packages[target];
  if (!pkg) throw new Error(`Unknown target ${target}. Known: ${Object.keys(config.packages).join(', ')}`);

  const archive = join(cacheDir, pkg.file);
  if (!existsSync(archive)) {
    const base = process.env.MQIJS_LOCAL_URL ?? config.baseUrl;
    await download(`${base.replace(/\/$/, '')}/${pkg.file}`, archive);
  }

  const actual = await sha256(archive);
  if (pkg.sha256 === null) {
    console.warn(`${pkg.file} has no pinned sha256. Computed: ${actual}`);
    if (!trustNewHash) {
      console.error('Refusing an unpinned package. Pin the hash in mq-client.json, or re-run with --trust-new-hash.');
      process.exit(1);
    }
  } else if (actual !== pkg.sha256) {
    rmSync(archive, { force: true });
    throw new Error(`sha256 mismatch for ${pkg.file}: expected ${pkg.sha256}, got ${actual}`);
  }

  const dest = join(root, 'apps', 'desktop', 'resources', 'mq-client', target);
  extract(archive, dest);
  // Read by the app for About and the log (ARC-022) and by packaging checks (NFR-041).
  writeFileSync(join(dest, 'mqx-client-version.json'), JSON.stringify({ vrmf: config.vrmf, file: pkg.file, sha256: actual }, null, 2));
  console.log(`IBM MQ client ${config.vrmf} ready in ${dest}`);
}
