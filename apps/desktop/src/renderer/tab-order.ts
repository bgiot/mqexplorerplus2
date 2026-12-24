/** Order of the document tabs (UI-023). The Start tab is not one of them: it always comes first. */

/** Puts the tab `id` before the one now at `to`; the number of tabs as `to` makes it the last. */
export function moveTab<T extends { id: string }>(tabs: readonly T[], id: string, to: number): T[] {
  const moved = tabs.find((t) => t.id === id);
  if (!moved) return [...tabs];
  const before = tabs.slice(0, to).filter((t) => t !== moved);
  const after = tabs.slice(to).filter((t) => t !== moved);
  return [...before, moved, ...after];
}

/** Where a tab dropped at `x` goes: before the first tab whose middle is further right. */
export function dropIndex(tabs: readonly { left: number; width: number }[], x: number): number {
  const index = tabs.findIndex((t) => x < t.left + t.width / 2);
  return index === -1 ? tabs.length : index;
}
