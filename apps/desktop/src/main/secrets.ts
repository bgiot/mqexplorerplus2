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
  encryptString(text: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

const SecretsSchema = z.object({ password: z.string().optional(), keyRepositoryPassword: z.string().optional() });
const FileSchema = z.object({ version: z.literal(1), entries: z.record(z.string(), z.string()) });
const nameOf = (key: string) => createHash('sha256').update(key).digest('hex');

export class SecretStore {
  private readonly file: string;
  private entries: Record<string, string>;

  constructor(
    dir: string,
    private readonly cipher: Cipher,
  ) {
    this.file = join(dir, 'secrets.bin');
    this.entries = this.load();
  }

  has(key: string): boolean {
    return nameOf(key) in this.entries;
  }

  /** Nothing when there are none, or when the OS cannot decrypt them any more (another user or computer). */
  get(key: string): Secrets {
    const encrypted = this.entries[nameOf(key)];
    if (encrypted === undefined) return {};
    try {
      return SecretsSchema.parse(JSON.parse(this.cipher.decryptString(Buffer.from(encrypted, 'base64'))));
    } catch {
      console.warn('A saved password could not be decrypted'); // never the reason: it may quote the text
      return {};
    }
  }

  /** Empty secrets remove the entry. */
  set(key: string, secrets: Secrets): void {
    const { [nameOf(key)]: _, ...others } = this.entries;
    const kept = Object.fromEntries(Object.entries(secrets).filter(([, v]) => v));
    if (Object.keys(kept).length > 0) others[nameOf(key)] = this.cipher.encryptString(JSON.stringify(kept)).toString('base64');
    this.write(others);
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
