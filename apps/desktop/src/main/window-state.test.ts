import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { placeWindow, WindowStateFile } from './window-state.ts';

const main = { x: 0, y: 25, width: 1440, height: 875 };
const right = { x: 1440, y: 0, width: 1920, height: 1080 };
const left = { x: -1920, y: 0, width: 1920, height: 1080 };
const at = (x: number, y: number, width = 1200, height = 800) => ({ x, y, width, height });

describe('placeWindow (UI-005)', () => {
  it.each([
    ['on the main screen', at(100, 50), [main]],
    ['on a second screen', at(1700, 100), [main, right]],
    ['on a screen to the left', at(-1500, 100), [main, left]],
    ['across two screens', at(900, 60), [main, right]],
    ['at the edge, with the invisible border of Windows', at(-7, 25), [main]],
  ])('keeps the place %s', (_where, saved, areas) => expect(placeWindow(saved, areas)).toEqual(saved));

  it('goes to the middle of the main screen when its screen is gone', () => {
    expect(placeWindow(at(1700, 100), [main])).toEqual(at(120, 63));
    expect(placeWindow(at(-1500, 100), [main, right])).toEqual(at(120, 63));
  });

  it('gets smaller when the main screen is', () => {
    expect(placeWindow(at(1440, 0, 1920, 1080), [main])).toEqual(main);
  });

  it('comes into view when only a part of it is, on the screen with most of it', () => {
    expect(placeWindow(at(1000, 700), [main])).toEqual(at(240, 100));
    expect(placeWindow(at(1300, 500), [main, right])).toEqual(at(1440, 280));
    expect(placeWindow(at(-300, -100), [main])).toEqual(at(0, 25));
  });

  it('keeps the place when no screen is known', () => expect(placeWindow(at(5000, 0), [])).toEqual(at(5000, 0)));
});

describe('WindowStateFile', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mqx-window-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('reads back what it wrote', () => {
    const state = { ...at(-1500, 20), maximized: true };
    const file = new WindowStateFile(dir);
    expect(file.read()).toBeUndefined();
    file.write(state);
    expect(new WindowStateFile(dir).read()).toEqual(state);
    expect(readdirSync(dir)).toEqual(['window-state.json']);
  });

  it.each(['', '{', '{}', '{"x":0,"y":0,"width":1,"height":1,"maximized":false}', '{"x":null,"y":0,"width":900,"height":600,"maximized":false}'])('ignores a file it cannot use: %s', (text) => {
    writeFileSync(join(dir, 'window-state.json'), text);
    expect(new WindowStateFile(dir).read()).toBeUndefined();
  });
});
