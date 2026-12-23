import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Icon, type IconName } from './Icon.tsx';

export interface MenuItem {
  label: string;
  icon?: IconName | undefined;
  title?: string | undefined;
  disabled: boolean;
  /** Starts a new group. */
  separated?: boolean | undefined;
  onSelect: () => void;
}

export interface MenuPosition {
  x: number;
  y: number;
}

/** Pop-up menu at a point of the window. Mount it to open it. */
export function Menu({ label, items, at, onClose }: { label: string; items: readonly MenuItem[]; at: MenuPosition; onClose: () => void }) {
  const menu = useRef<HTMLDivElement>(null);

  // Before paint: open in the top layer, then move it so that it fits in the window.
  useLayoutEffect(() => {
    const el = menu.current;
    if (!el) return;
    const before = document.activeElement;
    el.showPopover();
    el.style.left = `${Math.max(0, Math.min(at.x, window.innerWidth - el.offsetWidth - 4))}px`;
    el.style.top = `${Math.max(0, Math.min(at.y, window.innerHeight - el.offsetHeight - 4))}px`;
    el.querySelector<HTMLButtonElement>('button:enabled')?.focus();
    return () => {
      if (el.contains(document.activeElement) && before instanceof HTMLElement) before.focus();
    };
  }, [at]);

  const close = useEffectEvent(onClose);
  useEffect(() => {
    const outside = (e: Event) => {
      if (!(e.target instanceof Node && menu.current?.contains(e.target))) close();
    };
    const gone = () => close();
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('wheel', outside, true);
    window.addEventListener('blur', gone);
    window.addEventListener('resize', gone);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('wheel', outside, true);
      window.removeEventListener('blur', gone);
      window.removeEventListener('resize', gone);
    };
  }, []);

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      onClose();
      return;
    }
    const buttons = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button:enabled') ?? [])];
    const index = buttons.findIndex((b) => b === document.activeElement);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: buttons.length - 1 }[e.key];
    if (next === undefined || buttons.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    buttons[(next + buttons.length) % buttons.length]?.focus();
  }

  return (
    <div ref={menu} popover="manual" role="menu" aria-label={label} className="menu" onKeyDown={onKeyDown} onContextMenu={(e) => e.preventDefault()}>
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          className={item.separated ? 'separated' : undefined}
          title={item.title}
          disabled={item.disabled}
          onClick={() => {
            onClose();
            item.onSelect();
          }}
        >
          {item.icon && <Icon name={item.icon} />}
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function MenuButton({ label, items, disabled }: { label: string; items: readonly MenuItem[]; disabled: boolean }) {
  const [at, setAt] = useState<MenuPosition | undefined>();
  return (
    <>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={at !== undefined}
        disabled={disabled}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setAt({ x: box.left, y: box.bottom + 2 });
        }}
      >
        {label} <span aria-hidden="true">▾</span>
      </button>
      {at && <Menu label={label} items={items} at={at} onClose={() => setAt(undefined)} />}
    </>
  );
}
