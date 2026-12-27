import { describe, expect, it } from 'vitest';
import {
  bundledClientFolder,
  readVersion,
  listCommand,
  preferredQueueManager,
  resolveLocalInstallation,
  resolveRemoteClient,
  versionCommand,
  workerEnvironment,
  type ClientProbe,
} from './mq-client.ts';

function probe(platform: NodeJS.Platform, files: string[], extra: Partial<ClientProbe> = {}): ClientProbe {
  const set = new Set(files);
  return { platform, arch: 'x64', env: {}, bundledRoot: undefined, exists: (f) => set.has(f), ...extra };
}

describe('resolveRemoteClient (ARC-021)', () => {
  const linuxBundled = '/app/resources/mq-client/linux-x64';

  it('prefers the bundled client in auto mode', () => {
    const p = probe('linux', [`${linuxBundled}/lib64/libmqm_r.so`, '/opt/mqm/lib64/libmqm_r.so'], { bundledRoot: linuxBundled });
    expect(resolveRemoteClient({ mode: 'auto' }, p)).toEqual({ source: 'bundled', root: linuxBundled, libDir: `${linuxBundled}/lib64` });
  });

  it('falls back to an installed client when nothing is bundled (macOS)', () => {
    const p = probe('darwin', ['/opt/mqm/lib64/libmqm_r.dylib']);
    expect(resolveRemoteClient({ mode: 'auto' }, p)).toEqual({ source: 'installed', root: '/opt/mqm', libDir: '/opt/mqm/lib64' });
  });

  it('uses MQ_INSTALLATION_PATH before the default folder', () => {
    const p = probe('linux', ['/srv/mq/lib64/libmqm_r.so', '/opt/mqm/lib64/libmqm_r.so'], { env: { MQ_INSTALLATION_PATH: '/srv/mq' } });
    expect(resolveRemoteClient({ mode: 'installed' }, p)?.root).toBe('/srv/mq');
  });

  it('honours the installed choice even when a client is bundled', () => {
    const p = probe('win32', ['C:\\app\\mq\\bin64\\mqm.dll', 'C:\\Program Files\\IBM\\MQ\\bin64\\mqm.dll'], { bundledRoot: 'C:\\app\\mq' });
    expect(resolveRemoteClient({ mode: 'installed' }, p)).toEqual({
      source: 'installed', root: 'C:\\Program Files\\IBM\\MQ', libDir: 'C:\\Program Files\\IBM\\MQ\\bin64',
    });
  });

  it('checks a custom path and returns nothing when it holds no client', () => {
    const p = probe('linux', ['/custom/lib64/libmqm_r.so']);
    expect(resolveRemoteClient({ mode: 'custom', path: '/custom' }, p)?.source).toBe('custom');
    expect(resolveRemoteClient({ mode: 'custom', path: '/elsewhere' }, p)).toBeUndefined();
  });

  it('returns nothing when no client exists at all', () => {
    expect(resolveRemoteClient({ mode: 'auto' }, probe('darwin', []))).toBeUndefined();
  });
});

describe('resolveLocalInstallation (ARC-023, ARC-024)', () => {
  it('needs a server installation, never the bundled client', () => {
    const bundled = '/app/mq';
    const clientOnly = probe('linux', [`${bundled}/lib64/libmqm_r.so`, '/opt/mqm/lib64/libmqm_r.so'], { bundledRoot: bundled });
    expect(resolveLocalInstallation(clientOnly)).toBeUndefined();
    const server = probe('linux', ['/opt/mqm/lib64/libmqm_r.so', '/opt/mqm/bin/strmqm'], { bundledRoot: bundled });
    expect(resolveLocalInstallation(server)?.root).toBe('/opt/mqm');
  });
});

describe('queue manager to propose (CON-003)', () => {
  const line = (name: string, status: string, isDefault: string) => `QMNAME(${name})${' '.repeat(20)}STATUS(${status}) DEFAULT(${isDefault})\r\n`;

  it('asks dspmq of the installation', () => {
    expect(listCommand({ source: 'installed', root: '/opt/mqm', libDir: '/opt/mqm/lib64' }, 'linux').file).toBe('/opt/mqm/bin/dspmq');
    expect(listCommand({ source: 'installed', root: 'C:\\MQ', libDir: 'C:\\MQ\\bin64' }, 'win32').file).toBe('C:\\MQ\\bin64\\dspmq.exe');
  });

  it('prefers the default one, then a running one, then the first', () => {
    const ended = line('QM.A', 'Ended normally', 'no');
    const running = line('QM.B', 'Running', 'no');
    expect(preferredQueueManager(ended + running + line('QM.C', 'Ended immediately', 'yes'))).toBe('QM.C');
    expect(preferredQueueManager(ended + running)).toBe('QM.B');
    expect(preferredQueueManager(ended)).toBe('QM.A');
  });

  it('finds none in other output', () => {
    expect(preferredQueueManager('')).toBeUndefined();
    expect(preferredQueueManager('AMQ7048E: The queue manager name is either not valid or not known.')).toBeUndefined();
  });
});

describe('version of an installed client (ARC-022)', () => {
  it('asks dspmqver of that client', () => {
    expect(versionCommand({ source: 'installed', root: '/opt/mqm', libDir: '/opt/mqm/lib64' }, 'darwin').file).toBe('/opt/mqm/bin/dspmqver');
    expect(versionCommand({ source: 'custom', root: 'D:\\MQ', libDir: 'D:\\MQ\\bin64' }, 'win32').file).toBe('D:\\MQ\\bin64\\dspmqver.exe');
  });

  it('reads the version only', () => {
    expect(readVersion('10.0.1.0\n')).toBe('10.0.1.0');
    expect(readVersion('9.4.0.10\r\n')).toBe('9.4.0.10');
    expect(readVersion('AMQ8595E: failed 1.2.3.4 here')).toBeUndefined();
    expect(readVersion('')).toBeUndefined();
  });
});

describe('workerEnvironment (ARC-025)', () => {
  it('puts the bundled library folder first on the Linux library path', () => {
    const env = workerEnvironment({ source: 'bundled', root: '/b', libDir: '/b/lib64' }, 'linux', { LD_LIBRARY_PATH: '/usr/lib', HOME: '/h' });
    expect(env['LD_LIBRARY_PATH']).toBe('/b/lib64:/usr/lib');
    expect(env['MQIJS_PREFER_INSTALLED_LIBRARY']).toBe('1');
    expect(env['HOME']).toBe('/h');
    expect(env['MQ_INSTALLATION_PATH']).toBeUndefined();
  });

  it('extends PATH on Windows and names the installation', () => {
    const env = workerEnvironment({ source: 'installed', root: 'C:\\MQ', libDir: 'C:\\MQ\\bin64' }, 'win32', { PATH: 'C:\\Windows' });
    expect(env['PATH']).toBe('C:\\MQ\\bin64;C:\\Windows');
    // The usual name on Windows. With two names, a program would get only one of them.
    const usual = workerEnvironment({ source: 'installed', root: 'C:\\MQ', libDir: 'C:\\MQ\\bin64' }, 'win32', { Path: 'C:\\Windows', mqccsid: '500' });
    expect(Object.entries(usual).filter(([k]) => /^(?:path|mqccsid)$/iu.test(k))).toEqual([['MQCCSID', '1208'], ['PATH', 'C:\\MQ\\bin64;C:\\Windows']]);
    expect(workerEnvironment({ source: 'installed', root: '/m', libDir: '/m/lib64' }, 'linux', { ld_library_path: '/x' })).toMatchObject({ ld_library_path: '/x', LD_LIBRARY_PATH: '/m/lib64' });
    expect(env['MQ_INSTALLATION_PATH']).toBe('C:\\MQ');
  });

  it('names the folder for the data of the client only when there is one', () => {
    const location = { source: 'bundled', root: '/b', libDir: '/b/lib' } as const;
    expect(workerEnvironment(location, 'linux', {})).not.toHaveProperty('MQ_OVERRIDE_DATA_PATH');
    expect(workerEnvironment(location, 'win32', { HOME: 'C:\\u' }, 'C:\\own')).toMatchObject({ MQ_OVERRIDE_DATA_PATH: 'C:\\own', HOME: 'C:\\u' });
    expect(workerEnvironment(location, 'linux', { HOME: '/h' }, '/own')['HOME']).toBe('/own');
    expect(workerEnvironment(location, 'linux', { HOME: '/h' })['HOME']).toBe('/h');
  });

  it.each(['win32', 'linux', 'darwin'] as const)('makes the client use UTF-8 on %s, whatever the computer uses', (platform) => {
    const location = { source: 'bundled', root: '/b', libDir: '/b/lib' } as const;
    expect(workerEnvironment(location, platform, {})['MQCCSID']).toBe('1208');
    expect(workerEnvironment(location, platform, { MQCCSID: '850' })['MQCCSID']).toBe('1208');
  });
});

describe('bundledClientFolder (ARC-041, ARC-044)', () => {
  it('bundles on Windows and Linux x64 only', () => {
    expect(bundledClientFolder('win32', 'x64')).toBe('win32-x64');
    expect(bundledClientFolder('linux', 'x64')).toBe('linux-x64');
    expect(bundledClientFolder('linux', 'arm64')).toBeUndefined();
    expect(bundledClientFolder('darwin', 'arm64')).toBeUndefined();
  });
});
