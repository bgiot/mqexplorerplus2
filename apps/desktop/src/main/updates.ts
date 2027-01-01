/** Tells when there is a new version of the app (ARC-042, UI-080). Plain Node, so it is unit-tested without Electron. */
import { isPrerelease, latestVersion, newerVersions, wantsPrereleases } from '../shared/versions.ts';
import type { ReleasePart, Result } from '../shared/types.ts';
import { done } from './result.ts';
import type { SettingsStore } from './settings-store.ts';

const RELEASES = 'https://github.com/bgiot/mqexplorerplus2/releases';
const HOUR = 60 * 60 * 1000;

/** What follows the version in the name of an installer. Linux has three kinds, so there the user chooses. */
const INSTALLERS: Partial<Record<NodeJS.Platform, string>> = { win32: 'win-x64.exe', darwin: 'mac-arm64.dmg' };

/** `version` must have the form of a version, so that this always leads to our own releases. */
export function releaseAddress(version: string, part: ReleasePart, platform: NodeJS.Platform): string {
  const installer = part === 'installer' ? INSTALLERS[platform] : undefined;
  return installer ? `${RELEASES}/download/v${version}/MQ-Explorer-Plus-2-${version}-${installer}` : `${RELEASES}/tag/v${version}`;
}

export type Updates = ReturnType<typeof createUpdates>;

export function createUpdates(needs: {
  /** The version that runs. */
  installed: string;
  store: Pick<SettingsStore, 'settings' | 'updates' | 'update'>;
  /** All published versions. */
  readVersions: () => Promise<Result<string[]>>;
  /** What `toShow` gives may have changed. */
  onChange: () => void;
  openExternal: (address: string) => Promise<void>;
  now?: () => number;
}) {
  const { installed, store, readVersions, onChange, openExternal, now = Date.now } = needs;

  const latestOf = (versions: readonly string[]): string | undefined => {
    const newer = newerVersions(versions, installed); // again: the app can be newer now than when it looked
    return latestVersion(wantsPrereleases(store.settings, installed) ? newer : newer.filter((v) => !isPrerelease(v)));
  };

  /** A problem with the settings file must not hide the answer. */
  function remember(updates: SettingsStore['updates']): void {
    try {
      store.update({ updates });
    } catch (e) {
      console.error('Saving what was found about new versions failed', e instanceof Error ? e.message : e);
    }
  }

  /** The new version, or null when there is none. */
  async function check(): Promise<Result<string | null>> {
    const published = await readVersions();
    if (!published.ok) return published;
    const found = newerVersions(published.value, installed);
    remember({ ...store.updates, checkedAt: new Date(now()).toISOString(), found });
    onChange();
    return { ok: true, value: latestOf(found) ?? null };
  }

  let logged = '';
  /** At most once a day, and the user hears nothing when it fails. */
  async function checkWhenDue(): Promise<void> {
    const { checkedAt } = store.updates;
    const age = checkedAt === undefined ? Number.NaN : now() - Date.parse(checkedAt);
    if (!store.settings.checkForUpdates || (age >= 0 && age < 24 * HOUR)) return;
    const result = await check();
    const text = result.ok ? `New version: ${result.value ?? 'none'}` : ['Looking for a new version failed:', result.error.message, ...Object.values(result.error.details)].join(' ');
    if (text !== logged) console.info(text); // without internet it would be the same every hour
    logged = text;
  }

  /** Also for an app that stays open for days. Hourly, because a computer that sleeps or is offline can miss the right moment. */
  function start(): void {
    void checkWhenDue();
    setInterval(() => void checkWhenDue(), HOUR);
  }

  /** For the line in the window. */
  function toShow(): string | undefined {
    if (!store.settings.checkForUpdates) return undefined;
    const latest = latestOf(store.updates.found);
    return latest === store.updates.skipped ? undefined : latest;
  }

  function skip(version: string): Promise<Result<null>> {
    remember({ ...store.updates, skipped: version });
    onChange();
    return Promise.resolve(done);
  }

  async function openRelease({ version, part }: { version: string; part: ReleasePart }): Promise<Result<null>> {
    await openExternal(releaseAddress(version, part, process.platform));
    return done;
  }

  return { start, check, toShow, skip, openRelease };
}
