/** Secure connections (spec 03 §5.3) against the test queue manager; MQX_IT_TLS_DIR holds the keys it was given. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { RemoteConnectionParams, TlsOptions } from '@mqx/mq-core';
import { IbmQueueManagerConnection, MqOperationError } from '../src/index.ts';

const host = process.env['MQX_IT_HOST'] ?? '';
const keys = process.env['MQX_IT_TLS_DIR'] ?? '';
const port = Number(process.env['MQX_IT_PORT'] ?? 1414);
const queueManager = process.env['MQX_IT_QM'] ?? 'QM1';

/**
 * The MQ client sets up TLS once per process, and each connection of the app has its own process. So a test that
 * needs other keys disconnects first; the client then starts afresh.
 */
async function connect(params: RemoteConnectionParams): Promise<string> {
  try {
    const qm = await IbmQueueManagerConnection.connect(params);
    const { name } = qm.info;
    await qm.disconnect();
    return name;
  } catch (e) {
    if (e instanceof MqOperationError) return e.error.reasonName ?? e.error.message;
    throw e;
  }
}

describe.runIf(host !== '' && keys !== '')('TLS connections', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mqx-tls-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const user = { kind: 'remote', queueManager, userId: 'app', password: process.env['MQX_IT_APP_PASSWORD'] ?? 'passw0rd-app' } as const;
  const tls = (extra: Partial<TlsOptions> = {}): TlsOptions => ({ cipherSpec: 'ANY_TLS12_OR_HIGHER', keyRepository: join(keys, 'client.kdb'), ...extra });
  const withUser = (extra: Partial<TlsOptions> = {}): RemoteConnectionParams => ({ ...user, host, port, channel: 'MQX.TLS', tls: tls(extra) });

  it('uses a key repository with a stash file, and checks the peer name (CON-050)', async () => {
    expect(await connect(withUser({ peerName: 'CN=QM1' }))).toBe(queueManager);
    expect(await connect(withUser({ peerName: 'CN=OTHER' }))).toMatch(/^MQRC_SSL_/u); // which one depends on the client
  });

  it('uses a PKCS#12 key repository with its password', async () => {
    const p12 = { keyRepository: join(keys, 'client.p12') };
    expect(await connect(withUser({ ...p12, keyRepositoryPassword: 'mqx-test' }))).toBe(queueManager);
    expect(await connect(withUser({ ...p12, keyRepositoryPassword: 'wrong' }))).toBe('MQRC_KEY_REPOSITORY_ERROR');
  });

  it('refuses a queue manager it has no reason to trust', async () => {
    expect(await connect(withUser({ keyRepository: join(keys, 'stranger.kdb') }))).toBe('MQRC_SSL_INITIALIZATION_ERROR');
  });

  it('identifies the user with a certificate, without a password', async () => {
    const certificate = { kind: 'remote', queueManager, host, port, channel: 'MQX.MTLS' } as const;
    expect(await connect({ ...certificate, tls: tls({ certificateLabel: 'client' }) })).toBe(queueManager);
    expect(await connect({ ...certificate, tls: tls({ certificateLabel: 'nobody' }) })).toMatch(/^MQRC_/u);
  });

  it('finds the address and the cipher in a CCDT (CON-051)', async () => {
    const ccdtUrl = join(dir, 'ccdt.json');
    const channel = {
      name: 'MQX.TLS',
      type: 'clientConnection',
      clientConnection: { connection: [{ host, port }], queueManager },
      transmissionSecurity: { cipherSpecification: 'ANY_TLS12_OR_HIGHER' },
    };
    writeFileSync(ccdtUrl, JSON.stringify({ channel: [channel] }));
    expect(await connect({ ...user, ccdtUrl, tls: tls({ cipherSpec: '' }) })).toBe(queueManager);
    expect(await connect({ ...user, queueManager: 'OTHER', ccdtUrl, tls: tls({ cipherSpec: '' }) })).toBe('MQRC_Q_MGR_NAME_ERROR');
  });
});
