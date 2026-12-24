/** Size and place of the window, kept in window-state.json (UI-005). Plain Node, so it is unit-tested without Electron. */
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

const place = z.number().int().min(-1_000_000).max(1_000_000);
const size = z.number().int().min(200).max(100_000);
const WindowStateSchema = z.object({ x: place, y: place, width: size, height: size, maximized: z.boolean() });

export type WindowState = z.infer<typeof WindowStateSchema>;
export type Rectangle = Pick<WindowState, 'x' | 'y' | 'width' | 'height'>;

/** Windows counts the invisible border of a window, so one at the edge of a screen sticks out a little. */
const BORDER = 10;

function overlap(a: Rectangle, b: Rectangle): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return Math.max(0, width) * Math.max(0, height);
}

/**
 * Where to open a window that was at `saved`, given the free areas of the screens that are there now, main screen first.
 * It keeps its place when that is in view, also across two screens. When only a part is, it moves into the screen
 * with most of it. When nothing is, because its screen is gone, it goes to the middle of the main screen. It gets
 * smaller only when it does not fit.
 */
export function placeWindow(saved: Rectangle, areas: readonly Rectangle[]): Rectangle {
  const { x, y, width, height } = saved;
  const inner = { x: x + BORDER, y: y + BORDER, width: width - 2 * BORDER, height: height - 2 * BORDER };
  const inView = areas.reduce((sum, area) => sum + overlap(inner, area), 0);
  const [main] = areas;
  if (!main || inView >= inner.width * inner.height) return { x, y, width, height };
  const best = areas.reduce((a, b) => (overlap(saved, b) > overlap(saved, a) ? b : a));
  const fitted = { width: Math.min(width, best.width), height: Math.min(height, best.height) };
  const room = { x: best.width - fitted.width, y: best.height - fitted.height };
  if (inView === 0) return { x: main.x + Math.round(room.x / 2), y: main.y + Math.round(room.y / 2), ...fitted };
  return { x: Math.min(Math.max(x, best.x), best.x + room.x), y: Math.min(Math.max(y, best.y), best.y + room.y), ...fitted };
}

export const sameState = (a: WindowState, b: WindowState): boolean =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && a.maximized === b.maximized;

export class WindowStateFile {
  private readonly file: string;

  constructor(dir: string) {
    this.file = join(dir, 'window-state.json');
  }

  /** Undefined at the first start, or when the file cannot be used: nothing worth a message is lost. */
  read(): WindowState | undefined {
    try {
      return WindowStateSchema.parse(JSON.parse(readFileSync(this.file, 'utf8')));
    } catch {
      return undefined;
    }
  }

  write(state: WindowState): void {
    try {
      writeFileSync(`${this.file}.tmp`, JSON.stringify(state));
      renameSync(`${this.file}.tmp`, this.file);
    } catch (e) {
      console.warn('The place of the window could not be saved', e instanceof Error ? e.message : e);
    }
  }
}
