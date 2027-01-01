import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SecretStore, type Cipher } from './secrets.ts';

/** Stands in for the OS: reversible, and does not show the text. */
const hide = (bytes: Uint8Array) => Buffer.from(bytes.map((b) => b ^ 0x5a));
const cipher: Cipher = {
  encryptStringAsync: (text) => Promise.resolve(Buffer.concat([Buffer.from('v10'), hide(Buffer.from(text))])),
  decryptStringAsync: (bytes) => Promise.resolve({ result: hide(bytes.subarray(3)).toString(), shouldReEncrypt: false }),
};
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mqx-secrets-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('SecretStore (CON-034, CON-055)', () => {
  it('keeps passwords encrypted, without the connection they are for', async () => {
    await new SecretStore(dir, cipher).set('QM1/host', { password: 'top-secret', keyRepositoryPassword: '' });
    expect(readdirSync(dir)).toEqual(['secrets.bin']);
    const file = readFileSync(join(dir, 'secrets.bin'), 'utf8');
    expect(file).not.toContain('top-secret');
    expect(file).not.toContain('QM1');
    const again = new SecretStore(dir, cipher);
    expect(again.has('QM1/host')).toBe(true);
    expect(await again.get('QM1/host')).toEqual({ password: 'top-secret' });
    expect(await again.get('other')).toEqual({});
  });

  it('forgets one, or all that are no longer needed', async () => {
    const store = new SecretStore(dir, cipher);
    for (const key of ['a', 'b', 'c']) await store.set(key, { password: key });
    await store.set('a', {});
    store.keepOnly(['b']);
    expect(['a', 'b', 'c'].map((k) => new SecretStore(dir, cipher).has(k))).toEqual([false, true, false]);
  });

  it('goes on without a password that cannot be decrypted, or a damaged file', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await new SecretStore(dir, cipher).set('a', { password: 'x' });
    const broken: Cipher = { ...cipher, decryptStringAsync: () => Promise.reject(new Error('top-secret')) };
    expect(await new SecretStore(dir, broken).get('a')).toEqual({});
    expect(warn.mock.calls.flat().join()).not.toContain('top-secret');
    writeFileSync(join(dir, 'secrets.bin'), '{');
    expect(new SecretStore(dir, cipher).has('a')).toBe(false);
    warn.mockRestore();
  });

  it('on Linux, trusts only a key that the keyring keeps', async () => {
    const startingWith = (start: string): Cipher => ({ ...cipher, encryptStringAsync: (text) => Promise.resolve(Buffer.from(start + text)) });
    expect(await new SecretStore(dir, startingWith('v10'), 'linux').canProtect()).toBe(false); // the fixed key of Chromium
    expect(await new SecretStore(dir, startingWith('v11'), 'linux').canProtect()).toBe(true);
    const failing: Cipher = { ...cipher, encryptStringAsync: () => Promise.reject(new Error('no keyring')) };
    expect(await new SecretStore(dir, failing, 'linux').canProtect()).toBe(false);
  });

  it('elsewhere, does not touch the key only to ask', async () => {
    const encryptStringAsync = vi.fn(cipher.encryptStringAsync);
    for (const platform of ['darwin', 'win32'] as const) expect(await new SecretStore(dir, { ...cipher, encryptStringAsync }, platform).canProtect()).toBe(true);
    expect(encryptStringAsync).not.toHaveBeenCalled();
  });

  it('saves in the order it was asked, however long the OS takes', async () => {
    const waits = [30, 0, 10];
    const slow: Cipher = { ...cipher, encryptStringAsync: (text) => new Promise((resolve) => setTimeout(() => resolve(cipher.encryptStringAsync(text)), waits.shift())) };
    const store = new SecretStore(dir, slow);
    void store.set('a', { password: 'first' });
    void store.set('b', { password: 'b' });
    void store.set('a', { password: 'last' });
    expect(await store.get('a')).toEqual({ password: 'last' }); // waits for all three
    void store.set('b', { password: 'again' });
    await store.set('b', {});
    const again = new SecretStore(dir, cipher);
    expect([await again.get('a'), again.has('b')]).toEqual([{ password: 'last' }, false]);
  });

  it('does not bring back what was forgotten while it waited', async () => {
    const store = new SecretStore(dir, cipher);
    await store.set('old', { password: 'x' });
    const saving = store.set('new', { password: 'y' });
    store.keepOnly([]);
    await saving;
    expect([store.has('old'), store.has('new')]).toEqual([false, true]);
  });

  it('goes on after a password that could not be saved', async () => {
    const encryptStringAsync = vi.fn(cipher.encryptStringAsync).mockRejectedValueOnce(new Error('refused'));
    const store = new SecretStore(dir, { ...cipher, encryptStringAsync });
    await expect(store.set('a', { password: 'x' })).rejects.toThrow('refused');
    await store.set('a', { password: 'y' });
    expect(await store.get('a')).toEqual({ password: 'y' });
  });

  it('encrypts again when there is a better key', async () => {
    const encryptStringAsync = vi.fn(cipher.encryptStringAsync);
    const rotated: Cipher = { encryptStringAsync, decryptStringAsync: async (bytes) => ({ ...(await cipher.decryptStringAsync(bytes)), shouldReEncrypt: true }) };
    await new SecretStore(dir, cipher).set('a', { password: 'x' });
    const store = new SecretStore(dir, rotated);
    expect(await store.get('a')).toEqual({ password: 'x' });
    await vi.waitFor(() => expect(encryptStringAsync).toHaveBeenCalledOnce());
    expect(await store.get('a')).toEqual({ password: 'x' });
    // Not in the place of one that is saved meanwhile.
    const reading = store.get('a');
    void store.set('a', { password: 'new' });
    expect(await reading).toEqual({ password: 'x' });
    expect(await new Promise((resolve) => setTimeout(() => resolve(store.get('a')), 20))).toEqual({ password: 'new' });
  });
});
