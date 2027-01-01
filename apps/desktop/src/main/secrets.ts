/**
 * Passwords the user asked to remember (CON-034, CON-055): encrypted by the OS, in secrets.bin next to the settings.
 * They are read in main only, to open a connection. Plain Node, so it is unit-tested without Electron.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';

export interface Secrets {
  password?: string | undefined;
  keyRepositoryPassword?: string | undefined;
}

/** Electron's safeStorage. */
export interface Cipher {
  encryptStringAsync(text: string): Promise<Buffer>;
  /** `shouldReEncrypt`: there is a better key by now. */
  decryptStringAsync(encrypted: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
}

/** On Linux, how a text begins that was encrypted with the fixed key of Chromium, which everybody knows. Elsewhere all texts begin so. */
const FIXED_KEY = Buffer.from('v10');

const SecretsSchema = z.object({ password: z.string().optional(), keyRepositoryPassword: z.string().optional() });
const FileSchema = z.object({ version: z.literal(1), entries: z.record(z.string(), z.string()) });
const nameOf = (key: string) => createHash('sha256').update(key).digest('hex');

export class SecretStore {
  private readonly file: string;
  private entries: Record<string, string>;
  /** Done when all is saved that was asked for. Never fails. */
  private saving: Promise<unknown> = Promise.resolve();
  private protects: Promise<boolean> | undefined;

  constructor(
    dir: string,
    private readonly cipher: Cipher,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {
    this.file = join(dir, 'secrets.bin');
    this.entries = this.load();
  }

  has(key: string): boolean {
    return nameOf(key) in this.entries;
  }

  /**
   * CON-055: whether the OS keeps the key. Without a running keyring, Electron still encrypts on Linux, and says that it can:
   * only the encrypted text shows that the key is a fixed one. Elsewhere the OS always has a key; asking could make macOS
   * show a keychain question, so that waits until a password is really saved.
   */
  canProtect(): Promise<boolean> {
    this.protects ??= this.platform === 'linux' ? this.hasOwnKey() : Promise.resolve(true);
    return this.protects;
  }

  private async hasOwnKey(): Promise<boolean> {
    try {
      return !(await this.cipher.encryptStringAsync('test')).subarray(0, FIXED_KEY.length).equals(FIXED_KEY);
    } catch {
      return false;
    }
  }

  /** Nothing when there are none, or when the OS cannot decrypt them any more (another user or computer). */
  async get(key: string): Promise<Secrets> {
    await this.saving;
    const encrypted = this.entries[nameOf(key)];
    if (encrypted === undefined) return {};
    try {
      const { result, shouldReEncrypt } = await this.cipher.decryptStringAsync(Buffer.from(encrypted, 'base64'));
      const secrets = SecretsSchema.parse(JSON.parse(result));
      if (shouldReEncrypt) this.save(key, secrets, encrypted).catch(() => console.warn('A saved password could not be encrypted with the new key'));
      return secrets;
    } catch {
      console.warn('A saved password could not be decrypted'); // never the reason: it may quote the text
      return {};
    }
  }

  /** Empty secrets remove the entry. One at a time, so that what was asked for last counts. */
  set(key: string, secrets: Secrets): Promise<void> {
    return this.save(key, secrets);
  }

  /** `instead`: only while this is what is saved. */
  private save(key: string, secrets: Secrets, instead?: string): Promise<void> {
    const saved = this.saving.then(async () => {
      if (instead !== undefined && this.entries[nameOf(key)] !== instead) return;
      const kept = Object.fromEntries(Object.entries(secrets).filter(([, v]) => v));
      const encrypted = Object.keys(kept).length > 0 ? (await this.cipher.encryptStringAsync(JSON.stringify(kept))).toString('base64') : undefined;
      const { [nameOf(key)]: _, ...others } = this.entries; // only now: others can be gone since the wait
      this.write(encrypted === undefined ? others : { ...others, [nameOf(key)]: encrypted });
    });
    this.saving = saved.catch(() => undefined);
    return saved;
  }

  /** Forgets everything but these: passwords go together with their recent connections. */
  keepOnly(keys: readonly string[]): void {
    const names = new Set(keys.map(nameOf));
    const kept = Object.entries(this.entries).filter(([name]) => names.has(name));
    if (kept.length < Object.keys(this.entries).length) this.write(Object.fromEntries(kept));
  }

  private load(): Record<string, string> {
    if (!existsSync(this.file)) return {};
    try {
      return FileSchema.parse(JSON.parse(readFileSync(this.file, 'utf8'))).entries;
    } catch {
      console.warn('secrets.bin could not be read: saved passwords are lost');
      return {};
    }
  }

  private write(entries: Record<string, string>): void {
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify({ version: 1, entries }), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
    this.entries = entries;
  }
}
