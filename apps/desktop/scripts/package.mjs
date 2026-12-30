/**
 * Makes the installers (ARC-040, ARC-041, ARC-044) from the built app: run `pnpm build` first.
 *
 *   node scripts/package.mjs [win32|linux|darwin] [--dir | --only=deb]
 *
 * --dir makes the unpacked app without an installer, --only one of the kinds of installer.
 *
 * The result is in apps/desktop/release/<platform>/dist. Signing needs a certificate; see docs/releasing.md.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, sep } from 'node:path';
import { Arch, build, Platform } from 'electron-builder';
import { localNetworkText, setProgramId } from './mac-info.mjs';
import { thirdPartyNotices } from './notices.mjs';

const desktop = join(import.meta.dirname, '..');
const root = join(desktop, '../..');
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

const args = process.argv.slice(2);
const platform = args.find((a) => !a.startsWith('--')) ?? process.platform;
const target = {
  win32: { builder: Platform.WINDOWS, arch: 'x64', installers: ['nsis'] },
  linux: { builder: Platform.LINUX, arch: 'x64', installers: ['deb', 'rpm', 'AppImage'] },
  darwin: { builder: Platform.MAC, arch: 'arm64', installers: ['dmg'] }, // ibmmq has no x64 build for macOS
}[platform];
const release = join(desktop, 'release', platform);
if (!target) throw new Error(`Unknown platform ${platform}`);
const only = args.find((a) => a.startsWith('--only='))?.slice('--only='.length);
const folder = `${platform}-${target.arch}`;

const cliOut = join(root, 'apps/cli/out');
if (!existsSync(join(desktop, 'out/main/index.js')) || !existsSync(join(cliOut, 'mqx.js'))) throw new Error('Run pnpm build first');

// The bundled MQ client: the pinned version, complete and unmodified.
const { vrmf, packages } = readJson(join(root, 'mq-client.json'));
const client = join(desktop, 'resources/mq-client', folder);
const bundled = folder in packages;
const clientVersion = (dir) => (existsSync(join(dir, 'mqx-client-version.json')) ? readJson(join(dir, 'mqx-client-version.json')).vrmf : undefined);
if (bundled && clientVersion(client) !== vrmf) execFileSync(process.execPath, [join(root, 'scripts/fetch-mq-client.mjs'), folder], { stdio: 'inherit' });

// The Node.js that runs mqx (ARC-047): the app cannot, because of its fuses.
const nodeRuntime = join(desktop, 'resources/node', folder);
const nodeVersion = readJson(join(root, 'node-runtime.json')).version;
const versionOfNode = (dir) => (existsSync(join(dir, 'version.json')) ? readJson(join(dir, 'version.json')).version : undefined);
if (versionOfNode(nodeRuntime) !== nodeVersion) execFileSync(process.execPath, [join(root, 'scripts/fetch-node.mjs'), folder], { stdio: 'inherit' });

// The app folder holds just what runs. Everything is bundled by Vite except ibmmq, which loads a native addon.
const app = join(release, 'app');
const modules = join(release, 'modules');
rmSync(release, { recursive: true, force: true });
mkdirSync(app, { recursive: true });
cpSync(join(desktop, 'out'), join(app, 'out'), { recursive: true });
const { name: _, productName, version, description, main } = readJson(join(desktop, 'package.json'));
const manifest = {
  name: 'mq-explorer-plus-2',
  productName,
  version,
  description,
  main,
  desktopName: 'mq-explorer-plus-2.desktop', // ties the window to its launcher on Linux
  license: 'SEE LICENSE IN LICENSE.txt',
  author: { name: 'Bertrand Giot', email: 'noreply@users.noreply.github.com' }, // Linux packages must have an address
  homepage: 'https://github.com/bgiot/mqexplorerplus2',
};
writeFileSync(join(app, 'package.json'), JSON.stringify(manifest, null, 2));

const ibmmq = join(createRequire(join(desktop, 'package.json')).resolve('ibmmq/package.json'), '..');
const gypBuild = join(createRequire(join(ibmmq, 'package.json')).resolve('node-gyp-build/package.json'), '..');
for (const part of ['lib', 'package.json', 'LICENSE', `prebuilds/${folder}`]) cpSync(join(ibmmq, part), join(modules, 'ibmmq', part), { recursive: true, dereference: true });
for (const part of ['index.js', 'node-gyp-build.js', 'package.json', 'LICENSE']) cpSync(join(gypBuild, part), join(modules, 'node-gyp-build', part));

// mqx: `bin` has just the command, so that nothing else gets into the PATH; `cli` has the rest.
const cli = join(release, 'cli');
cpSync(cliOut, cli, { recursive: true });
writeFileSync(join(cli, 'package.json'), JSON.stringify({ name: 'mqx', version, type: 'module', license: 'SEE LICENSE IN LICENSE.txt' }, null, 2));
cpSync(nodeRuntime, join(cli, 'node'), { recursive: true });
const command = platform === 'win32' ? 'mqx.cmd' : 'mqx';
cpSync(join(root, 'apps/cli/launcher', command), join(release, 'bin', command));
if (platform === 'linux') symlinkSync('/opt/mq-explorer-plus-2/resources/bin/mqx', join(release, 'mqx'));

writeFileSync(join(release, 'THIRD-PARTY-NOTICES.txt'), thirdPartyNotices(bundled ? vrmf : undefined, nodeVersion));

const { env } = process;
// A secret that is not set arrives from GitHub Actions as an empty variable, which electron-builder takes for a certificate.
for (const name of Object.keys(env)) if (/^(WIN_)?CSC_|^(APPLE|AZURE)_/u.test(name) && !env[name]) Reflect.deleteProperty(env, name);
const azure = env.AZURE_SIGN_ENDPOINT && {
  endpoint: env.AZURE_SIGN_ENDPOINT,
  codeSigningAccountName: env.AZURE_SIGN_ACCOUNT,
  certificateProfileName: env.AZURE_SIGN_PROFILE,
  publisherName: env.AZURE_SIGN_PUBLISHER,
};
// Signing would change the programs of IBM and Node.js, which are signed already.
const clientPrograms = bundled
  ? readdirSync(client, { recursive: true })
      .filter((f) => f.endsWith('.exe'))
      .map((f) => `!${sep}${basename(f)}`)
  : [];
const signsMac = Boolean(env.CSC_LINK || env.CSC_NAME);

// Installs the link /usr/bin/mqx, and removes it with the package.
const commandLink = [`${join(release, 'mqx')}=/usr/bin/mqx`];

const appId = 'be.dotconsulting.mqexplorerplus2';

await build({
  projectDir: desktop,
  targets: target.builder.createTarget(args.includes('--dir') ? 'dir' : only ? [only] : target.installers, Arch[target.arch]),
  publish: 'never',
  config: {
    appId,
    // On Linux this names the folder in /opt. Chromium's sandbox helper cannot start an app from a path with spaces.
    productName: platform === 'linux' ? 'mq-explorer-plus-2' : productName,
    copyright: '© Bertrand Giot',
    artifactName: 'MQ-Explorer-Plus-2-${version}-${os}-${arch}.${ext}',
    directories: { app: `release/${platform}/app`, output: `release/${platform}/dist`, buildResources: 'build' },
    electronVersion: readJson(createRequire(join(desktop, 'package.json')).resolve('electron/package.json')).version,
    // The app folder is complete: no collecting of node_modules, which would take in the whole workspace.
    beforeBuild: () => Promise.resolve(false),
    files: ['**/*', { from: '../modules', to: 'node_modules' }],
    asarUnpack: ['**/*.node'],
    extraResources: [
      { from: '../../LICENSE', to: 'LICENSE.txt' },
      { from: `release/${platform}/THIRD-PARTY-NOTICES.txt`, to: 'THIRD-PARTY-NOTICES.txt' },
      { from: `release/${platform}/cli`, to: 'cli' },
      { from: `release/${platform}/modules`, to: 'cli/node_modules' },
      { from: `release/${platform}/bin`, to: 'bin' },
      ...(bundled ? [{ from: `resources/mq-client/${folder}`, to: `mq-client/${folder}` }] : []),
    ],
    // See .claude/skills/electron-architecture/references/security.md.
    electronFuses: {
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
      enableCookieEncryption: true,
    },
    win: { icon: 'build/icon.ico', signExts: [...clientPrograms, `!${sep}node.exe`], ...(azure ? { azureSignOptions: azure } : {}) },
    nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, deleteAppDataOnUninstall: false },
    mac: {
      icon: 'build/icon.icns',
      category: 'public.app-category.developer-tools',
      hardenedRuntime: true,
      gatekeeperAssess: false,
      entitlements: 'build/entitlements.mac.plist',
      entitlementsInherit: 'build/entitlements.mac.plist',
      extendInfo: { NSLocalNetworkUsageDescription: localNetworkText },
      // Without a certificate the app still needs an ad-hoc signature to run on Apple silicon.
      ...(signsMac ? {} : { identity: '-', notarize: false }),
    },
    linux: { executableName: 'mq-explorer-plus-2', syncDesktopName: true, icon: 'build/icon.png', category: 'Development', synopsis: 'Explorer for IBM MQ queue managers', desktop: { entry: { Name: productName } } },
    deb: { fpm: commandLink },
    rpm: { fpm: commandLink },
    // Before signing.
    async afterPack({ appOutDir, packager }) {
      if (platform === 'darwin') setProgramId(join(appOutDir, `${productName}.app`, 'Contents/MacOS', productName), `${appId} ${version}`); // CON-072
      // NFR-041: the package has the pinned client and Node.js.
      const resources = packager.getResourcesDir(appOutDir);
      if (versionOfNode(join(resources, 'cli/node')) !== nodeVersion) throw new Error(`The package does not have Node.js ${nodeVersion}`);
      if (!bundled) return;
      const found = clientVersion(join(resources, 'mq-client', folder));
      if (found !== vrmf) throw new Error(`The package has MQ client ${found}, not ${vrmf}`);
    },
  },
});

// electron-builder only warns when it did not notarise the app, and macOS would then refuse it on other computers.
if (platform === 'darwin' && signsMac) {
  execFileSync('xcrun', ['stapler', 'validate', join(release, 'dist', `mac-${target.arch}`, `${productName}.app`)], { stdio: 'inherit' });
}
