import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SecretStore, type Cipher } from './secrets.ts';

/** Stands in for the OS: reversible, and does not show the text. */
const cipher: Cipher = {
  encryptString: (text) => Buffer.from(Buffer.from(text).map((b) => b ^ 0x5a)),
  decryptString: (bytes) => Buffer.from(bytes.map((b) => b ^ 0x5a)).toString(),
};
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mqx-secrets-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('SecretStore (CON-034, CON-055)', () => {
  it('keeps passwords encrypted, without the connection they are for', () => {
    new SecretStore(dir, cipher).set('QM1/host', { password: 'top-secret', keyRepositoryPassword: '' });
    expect(readdirSync(dir)).toEqual(['secrets.bin']);
    const file = readFileSync(join(dir, 'secrets.bin'), 'utf8');
    expect(file).not.toContain('top-secret');
    expect(file).not.toContain('QM1');
    const again = new SecretStore(dir, cipher);
    expect(again.has('QM1/host')).toBe(true);
    expect(again.get('QM1/host')).toEqual({ password: 'top-secret' });
    expect(again.get('other')).toEqual({});
  });

  it('forgets one, or all that are no longer needed', () => {
    const store = new SecretStore(dir, cipher);
    for (const key of ['a', 'b', 'c']) store.set(key, { password: key });
    store.set('a', {});
    store.keepOnly(['b']);
    expect(['a', 'b', 'c'].map((k) => new SecretStore(dir, cipher).has(k))).toEqual([false, true, false]);
  });

  it('goes on without a password that cannot be decrypted, or a damaged file', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    new SecretStore(dir, cipher).set('a', { password: 'x' });
    const broken = { ...cipher, decryptString: () => { throw new Error('top-secret'); } };
    expect(new SecretStore(dir, broken).get('a')).toEqual({});
    expect(warn.mock.calls.flat().join()).not.toContain('top-secret');
    writeFileSync(join(dir, 'secrets.bin'), '{');
    expect(new SecretStore(dir, cipher).has('a')).toBe(false);
    warn.mockRestore();
  });
});
