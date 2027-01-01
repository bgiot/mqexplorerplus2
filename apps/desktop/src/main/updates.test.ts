import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Result, Settings } from '../shared/types.ts';
import { SettingsStore } from './settings-store.ts';
import { createUpdates, releaseAddress } from './updates.ts';

let dir: string;
beforeEach(() => {
  vi.useFakeTimers();
  dir = mkdtempSync(join(tmpdir(), 'mqx-updates-'));
  vi.spyOn(console, 'info').mockReturnValue();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const HOUR = 60 * 60 * 1000;

/** The app, started with this version. `web` can be changed later. */
function start(installed: string, web: { published: string[] | undefined }, at = Date.UTC(2027, 0, 1)) {
  const store = new SettingsStore(dir);
  const time = { now: at };
  const onChange = vi.fn();
  const readVersions = vi.fn((): Promise<Result<string[]>> =>
    Promise.resolve(web.published ? { ok: true, value: web.published } : { ok: false, error: { message: 'No answer.', details: { Reason: 'net::ERR_FAILED' } } }),
  );
  const openExternal = vi.fn(() => Promise.resolve());
  const updates = createUpdates({ installed, store, readVersions, onChange, openExternal, now: () => time.now });
  const set = (patch: Partial<Settings>) => store.update({ settings: { ...store.settings, ...patch } });
  /** Lets time pass, with the app open. */
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; left -= HOUR) {
      time.now += HOUR;
      await vi.advanceTimersByTimeAsync(HOUR);
    }
  };
  /** Starts looking, and waits for the first answer. */
  const look = async () => {
    updates.start();
    await vi.advanceTimersByTimeAsync(0);
  };
  return { updates, store, time, onChange, readVersions, openExternal, set, pass, look };
}

describe('new versions (ARC-042, UI-080)', () => {
  it('looks at start, at most once a day, and remembers what it found', async () => {
    const web = { published: ['1.0.0', '1.0.1'] };
    const first = start('1.0.0', web);
    expect(first.updates.toShow()).toBeUndefined();
    await first.look();
    expect(first.updates.toShow()).toBe('1.0.1');
    expect(first.onChange).toHaveBeenCalledOnce();

    web.published = ['1.0.0', '1.0.1', '1.0.2'];
    const again = start('1.0.0', web, first.time.now + 23 * HOUR);
    await again.look();
    expect(again.readVersions).not.toHaveBeenCalled();
    expect(again.updates.toShow()).toBe('1.0.1');
    await again.pass(HOUR);
    expect(again.updates.toShow()).toBe('1.0.2');
  });

  it('looks once a day while it stays open, and every hour when nothing answers', async () => {
    const web: { published: string[] | undefined } = { published: ['1.0.0'] };
    const { updates, readVersions, look, pass, onChange } = start('1.0.0', web);
    await look();
    await pass(23 * HOUR);
    expect(readVersions).toHaveBeenCalledTimes(1);
    web.published = undefined;
    await pass(5 * HOUR);
    expect(readVersions).toHaveBeenCalledTimes(6);
    expect(vi.mocked(console.info).mock.calls).toEqual([['New version: none'], ['Looking for a new version failed: No answer. net::ERR_FAILED']]);
    web.published = ['1.0.0', '1.0.1'];
    await pass(HOUR);
    expect(updates.toShow()).toBe('1.0.1');
    expect(onChange).toHaveBeenCalledTimes(2);
    await pass(23 * HOUR);
    expect(readVersions).toHaveBeenCalledTimes(7);
  });

  it('looks again when the clock was set back', async () => {
    const web = { published: ['1.0.1'] };
    await start('1.0.0', web).look();
    const earlier = start('1.0.0', web, Date.UTC(2026, 0, 1));
    await earlier.look();
    expect(earlier.readVersions).toHaveBeenCalledOnce();
  });

  it('says nothing without an answer, and tries again at the next start', async () => {
    const web: { published: string[] | undefined } = { published: undefined };
    const first = start('1.0.0', web);
    await first.look();
    expect(first.onChange).not.toHaveBeenCalled();
    expect(await first.updates.check()).toMatchObject({ ok: false, error: { message: 'No answer.' } });
    web.published = ['1.0.1'];
    const next = start('1.0.0', web);
    await next.look();
    expect(next.updates.toShow()).toBe('1.0.1');
  });

  it('shows nothing any more once that version is installed', async () => {
    await start('1.0.0', { published: ['1.0.1', '1.0.2'] }).look();
    expect(start('1.0.1', { published: [] }).updates.toShow()).toBe('1.0.2');
    expect(start('1.0.2', { published: [] }).updates.toShow()).toBeUndefined();
  });

  it('counts pre-releases only when asked, also for what it found before', async () => {
    const { updates, set, openExternal } = start('1.0.0', { published: ['1.0.1', '1.1.0-rc.2', '1.1.0-rc.1'] });
    expect(await updates.check()).toEqual({ ok: true, value: '1.0.1' });
    set({ prereleases: true });
    expect(updates.toShow()).toBe('1.1.0-rc.2');
    expect(await updates.check()).toEqual({ ok: true, value: '1.1.0-rc.2' });
    set({ prereleases: false });
    expect(updates.toShow()).toBe('1.0.1');
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('counts them for who has a pre-release, unless the setting is off', async () => {
    const { updates, set } = start('1.0.0-rc.8', { published: ['1.0.0-rc.8', '1.0.0-rc.9'] });
    expect(await updates.check()).toEqual({ ok: true, value: '1.0.0-rc.9' });
    set({ prereleases: false });
    expect(updates.toShow()).toBeUndefined();
    expect(await updates.check()).toEqual({ ok: true, value: null });
    expect(await start('1.0.0-rc.8', { published: ['1.0.0-rc.9', '1.0.0'] }).updates.check()).toEqual({ ok: true, value: '1.0.0' });
  });

  it('skips one version, not the next, and the menu still finds it', async () => {
    const web = { published: ['1.0.1'] };
    const { updates, onChange } = start('1.0.0', web);
    await updates.check();
    await updates.skip('1.0.1');
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(updates.toShow()).toBeUndefined();
    expect(await updates.check()).toEqual({ ok: true, value: '1.0.1' });
    expect(start('1.0.0', web).updates.toShow()).toBeUndefined();
    web.published = ['1.0.1', '1.0.2'];
    await updates.check();
    expect(updates.toShow()).toBe('1.0.2');
  });

  it('does not look by itself when that is off, and then shows nothing', async () => {
    const { updates, set, readVersions, look, pass } = start('1.0.0', { published: ['1.0.1'] });
    set({ checkForUpdates: false });
    await look();
    await pass(30 * HOUR);
    expect(readVersions).not.toHaveBeenCalled();
    expect(await updates.check()).toEqual({ ok: true, value: '1.0.1' });
    expect(updates.toShow()).toBeUndefined();
    set({ checkForUpdates: true });
    expect(updates.toShow()).toBe('1.0.1');
  });

  it('still answers when the settings file cannot be written', async () => {
    vi.spyOn(console, 'error').mockReturnValue();
    const { updates, store } = start('1.0.0', { published: ['1.0.1'] });
    vi.spyOn(store, 'update').mockImplementation(() => {
      throw new Error('The disk is full');
    });
    expect(await updates.check()).toEqual({ ok: true, value: '1.0.1' });
  });

  it('opens the notes, and the installer of this system', async () => {
    const base = 'https://github.com/bgiot/mqexplorerplus2/releases';
    expect(releaseAddress('1.0.1', 'notes', 'win32')).toBe(`${base}/tag/v1.0.1`);
    expect(releaseAddress('1.0.1', 'installer', 'win32')).toBe(`${base}/download/v1.0.1/MQ-Explorer-Plus-2-1.0.1-win-x64.exe`);
    expect(releaseAddress('1.1.0-rc.1', 'installer', 'darwin')).toBe(`${base}/download/v1.1.0-rc.1/MQ-Explorer-Plus-2-1.1.0-rc.1-mac-arm64.dmg`);
    expect(releaseAddress('1.0.1', 'installer', 'linux')).toBe(`${base}/tag/v1.0.1`);
    const { updates, openExternal } = start('1.0.0', { published: [] });
    await updates.openRelease({ version: '1.0.1', part: 'notes' });
    expect(openExternal).toHaveBeenCalledWith(`${base}/tag/v1.0.1`);
  });
});
