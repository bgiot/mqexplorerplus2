/** Text of THIRD-PARTY-NOTICES.txt: every npm package whose code is in the app, with its licence (ARC-045). */
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const desktop = join(import.meta.dirname, '..');

/** Folder of a package as seen from another package. */
function folderOf(name, from) {
  for (const base of createRequire(join(from, 'package.json')).resolve.paths(name) ?? []) {
    const folder = join(base, name);
    if (existsSync(join(folder, 'package.json'))) return realpathSync(folder);
  }
  throw new Error(`Package ${name}, needed by ${from}, is not installed`);
}

const manifest = (folder) => JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));

export function thirdPartyNotices(vrmf, nodeVersion) {
  const packages = new Map();
  const add = (name, from) => {
    const folder = folderOf(name, from);
    const { version, license, dependencies = {} } = manifest(folder);
    const id = `${name} ${version}`;
    if (packages.has(id)) return;
    const file = readdirSync(folder).find((f) => /^licen[cs]e/iu.test(f));
    if (!file) throw new Error(`${id} has no licence file`);
    packages.set(id, `${id} (${license})\n\n${readFileSync(join(folder, file), 'utf8').trim()}`);
    // Of the dependencies of ibmmq, only node-gyp-build is in the app; the others build it.
    for (const d of name === 'ibmmq' ? ['node-gyp-build'] : Object.keys(dependencies)) add(d, folder);
  };
  const { dependencies } = manifest(desktop);
  // The workspace packages have no dependencies of their own besides ibmmq.
  for (const name of [...Object.keys(dependencies).filter((d) => !d.startsWith('@mqx/')), 'react', 'react-dom']) add(name, desktop);

  const line = '-'.repeat(78);
  return [
    'MQ Explorer Plus 2 contains the following third-party software.',
    'Electron and Chromium: see LICENSE.electron.txt and LICENSES.chromium.html where the app is installed,\nor https://github.com/electron/electron',
    `Node.js ${nodeVersion}, which runs mqx, from https://nodejs.org. Its licence, with those of the software in it, is in cli/node/LICENSE,\nnext to this file.`,
    ...(vrmf
      ? [
          `IBM MQ C redistributable client ${vrmf}, (C) Copyright IBM Corp., unmodified.\nIts licence terms and notices are in mq-client/*/licenses, next to this file. IBM and IBM MQ are trademarks of\nInternational Business Machines Corporation. MQ Explorer Plus is not a product of IBM, nor endorsed by IBM.`,
        ]
      : []),
    ...[...packages].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, text]) => text),
  ].join(`\n\n${line}\n\n`).concat('\n');
}
