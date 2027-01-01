/** Versions of the app (ARC-042): 1.2.3, or 1.2.3-rc.4 for a pre-release. */
import type { Settings } from './types.ts';

const VERSION = /^(\d{1,5})\.(\d{1,5})\.(\d{1,5})(?:-([a-z]{1,10})\.(\d{1,5}))?$/u;

export const isVersion = (text: string): boolean => VERSION.test(text);
export const isPrerelease = (version: string): boolean => version.includes('-');

/** Until the user chooses, someone with a pre-release hears about the next one, and nobody else does (UI-080). */
export const wantsPrereleases = (settings: Settings, installed: string): boolean => settings.prereleases ?? isPrerelease(installed);

/** Negative when `a` comes before `b`. Both must be versions. */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => VERSION.exec(v) ?? []);
  for (const part of [1, 2, 3]) {
    const difference = Number(x?.[part]) - Number(y?.[part]);
    if (difference !== 0) return difference;
  }
  const [kindX, kindY] = [x?.[4], y?.[4]];
  if (kindX === kindY) return Number(x?.[5] ?? 0) - Number(y?.[5] ?? 0);
  if (kindX === undefined) return 1; // the final version comes after its pre-releases
  if (kindY === undefined) return -1;
  return kindX < kindY ? -1 : 1;
}

/** The published versions that come after this one. Anything that is not a version is left out. */
export const newerVersions = (published: readonly string[], installed: string): string[] =>
  isVersion(installed) ? published.filter((v) => isVersion(v) && compareVersions(v, installed) > 0) : [];

export const latestVersion = (versions: readonly string[]): string | undefined => versions.toSorted(compareVersions).at(-1);
