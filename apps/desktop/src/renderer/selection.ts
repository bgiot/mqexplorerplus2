import { useMemo, useState } from 'react';

/**
 * Checked rows of a list (EXP-004, MSG-010). Only rows in view count as selected, so an action never touches a
 * row the filters hide.
 */
export function useSelection(shown: readonly string[]) {
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const selected = useMemo(() => new Set(shown.filter((key) => checked.has(key))), [shown, checked]);
  return {
    selected,
    toggle: (key: string) =>
      setChecked((old) => {
        const next = new Set(old);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
    selectAll: (all: boolean) => setChecked(new Set(all ? shown : [])),
    select: (select: readonly string[], deselect: readonly string[]) =>
      setChecked((old) => {
        const next = new Set(old);
        for (const key of deselect) next.delete(key);
        for (const key of select) next.add(key);
        return next;
      }),
    invert: () => setChecked(new Set(shown.filter((key) => !selected.has(key)))),
  };
}
