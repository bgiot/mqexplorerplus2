import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from './settings.ts';
import { compareVersions, isPrerelease, isVersion, latestVersion, newerVersions, wantsPrereleases } from './versions.ts';

const inOrder = ['1.0.0-beta.10', '1.0.0-rc.1', '1.0.0-rc.9', '1.0.0-rc.10', '1.0.0', '1.0.1-rc.1', '1.0.1', '1.0.10', '1.2.0', '1.10.0-rc.1', '1.10.0', '2.0.0'];

describe('versions (ARC-042)', () => {
  it('knows which one comes first', () => {
    for (const [i, a] of inOrder.entries()) {
      for (const [j, b] of inOrder.entries()) expect(Math.sign(compareVersions(a, b)), `${a} and ${b}`).toBe(Math.sign(i - j));
    }
    expect(latestVersion(inOrder.toReversed())).toBe('2.0.0');
    expect(latestVersion([])).toBeUndefined();
  });

  it('takes nothing else for a version', () => {
    for (const text of inOrder) expect(isVersion(text)).toBe(true);
    for (const text of ['', 'v1.0.0', '1.0', '1.0.0.0', '1.0.0-rc', '1.0.0-rc.1/../../evil', '1.0.0 ', '1.0.0\n', '1.0.123456', '../1.0.0', '1.0.0-RC.1']) {
      expect(isVersion(text), JSON.stringify(text)).toBe(false);
    }
  });

  it('finds the newer ones, and leaves out what is not a version', () => {
    expect(newerVersions(['1.0.1', '1.0.0', 'latest', '1.0.0-rc.9', '1.1.0-rc.1'], '1.0.0')).toEqual(['1.0.1', '1.1.0-rc.1']);
    expect(newerVersions(['1.0.0', '1.0.0-rc.9'], '1.0.0-rc.8')).toEqual(['1.0.0', '1.0.0-rc.9']);
    expect(newerVersions(['1.0.1'], 'a build of my own')).toEqual([]);
  });

  it('counts pre-releases for who has one, until the setting is changed (UI-080)', () => {
    expect([isPrerelease('1.0.0-rc.8'), isPrerelease('1.0.0')]).toEqual([true, false]);
    expect([wantsPrereleases(DEFAULT_SETTINGS, '1.0.0-rc.8'), wantsPrereleases(DEFAULT_SETTINGS, '1.0.0')]).toEqual([true, false]);
    expect([wantsPrereleases({ ...DEFAULT_SETTINGS, prereleases: false }, '1.0.0-rc.8'), wantsPrereleases({ ...DEFAULT_SETTINGS, prereleases: true }, '1.0.0')]).toEqual([false, true]);
  });
});
