import type { IconName } from './Icon.tsx';
import type { MenuItem } from './Menu.tsx';

/** Something to do with the selected rows of a list, or with one row through its context menu (EXP-004). */
export interface RowAction<R> {
  label: string;
  icon?: IconName;
  title?: string;
  /** Has its own button in the toolbar; the others are together in a menu. */
  button?: boolean;
  /** Starts a new group in menus. */
  separated?: boolean;
  /** Whether it applies to these rows; there is at least one. */
  enabled: (rows: R[]) => boolean;
  run: (rows: R[]) => void;
}

export function menuItems<R>(actions: readonly RowAction<R>[], rows: R[], ready: boolean): MenuItem[] {
  return actions.map((a) => ({
    label: a.label,
    icon: a.icon,
    title: a.title,
    separated: a.separated,
    disabled: !ready || rows.length === 0 || !a.enabled(rows),
    onSelect: () => a.run(rows),
  }));
}
