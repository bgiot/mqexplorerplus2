/**
 * settings.json (spec 09 §2): settings and recent connections. Plain Node, so it is unit-tested without Electron.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SettingsFileSchema, ThemeSchema, type KnownUpdates } from '../shared/schemas.ts';
import { DEFAULT_SETTINGS } from '../shared/settings.ts';
import type { QueueParser, RecentConnection, Settings } from '../shared/types.ts';

/** Raise it with every incompatible change, and convert older files in `load` keeping a backup (SET-010). */
const SCHEMA_VERSION = 1;

interface StoredData {
  settings: Settings;
  recentConnections: RecentConnection[];
  /** Last used first. */
  queueParsers: QueueParser[];
  /** The settings of v1 were imported or declined (SET-020). */
  v1Offered: boolean;
  updates: KnownUpdates;
}

const MAX_QUEUE_PARSERS = 200;

export class SettingsStore {
  private data: StoredData;
  /** Set when the file could not be used (SET-012): shown to the user. */
  readonly notice: string | undefined;
  private readonly file: string;

  constructor(private readonly dir: string) {
    this.file = join(dir, 'settings.json');
    const { data, notice } = this.load();
    this.data = data;
    this.notice = notice;
  }

  get settings(): Settings {
    return this.data.settings;
  }

  get recentConnections(): readonly RecentConnection[] {
    return this.data.recentConnections;
  }

  get v1Offered(): boolean {
    return this.data.v1Offered;
  }

  /** UI-080 */
  get updates(): KnownUpdates {
    return this.data.updates;
  }

  /** PRS-022 */
  queueParser(queueManagerId: string, queue: string): string | undefined {
    return this.data.queueParsers.find((p) => p.queueManagerId === queueManagerId && p.queue === queue)?.path;
  }

  rememberQueueParser(parser: QueueParser): void {
    const others = this.data.queueParsers.filter((p) => p.queueManagerId !== parser.queueManagerId || p.queue !== parser.queue);
    this.update({ queueParsers: [parser, ...others].slice(0, MAX_QUEUE_PARSERS) });
  }

  /** Writes first, then changes the values in memory; throws when the file cannot be written. */
  update(patch: Partial<StoredData>): void {
    const next = { ...this.data, ...patch };
    next.recentConnections = next.recentConnections.slice(0, next.settings.maxRecentConnections);
    this.write(next);
    this.data = next;
  }

  private load(): { data: StoredData; notice?: string } {
    const defaults: StoredData = { settings: { ...DEFAULT_SETTINGS, theme: this.themeOfM0() }, recentConnections: [], queueParsers: [], v1Offered: false, updates: { found: [] } };
    if (!existsSync(this.file)) return { data: defaults };
    try {
      const { schemaVersion: _, ...data } = SettingsFileSchema.parse(JSON.parse(readFileSync(this.file, 'utf8')));
      return { data };
    } catch {
      const kept = `settings.corrupt-${new Date().toISOString().replace(/[:.]/gu, '-')}.json`;
      try {
        renameSync(this.file, join(this.dir, kept));
        return { data: defaults, notice: `The settings file could not be read. Default settings are used; the old file was kept as ${kept}. Saved passwords stay until the next start, for when you repair that file and put it back.` };
      } catch {
        return { data: defaults, notice: 'The settings file could not be read. Default settings are used.' };
      }
    }
  }

  /** Development builds before settings.json kept only the theme, in preferences.json. */
  private themeOfM0(): Settings['theme'] {
    try {
      const old = JSON.parse(readFileSync(join(this.dir, 'preferences.json'), 'utf8')) as { theme?: unknown };
      return ThemeSchema.parse(old.theme);
    } catch {
      return DEFAULT_SETTINGS.theme;
    }
  }

  /** SET-011: write a temporary file, then rename it over the old one. */
  private write(data: StoredData): void {
    mkdirSync(this.dir, { recursive: true });
    const temporary = `${this.file}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...data }, null, 2));
      renameSync(temporary, this.file);
    } catch (e) {
      rmSync(temporary, { force: true });
      throw e;
    }
  }
}
