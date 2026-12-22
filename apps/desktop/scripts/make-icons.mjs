// Makes the icon files from build/icon.svg. On macOS: pnpm --filter @mqx/desktop icons
import { app, BrowserWindow } from 'electron';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const build = join(import.meta.dirname, '../build');
const svg = readFileSync(join(build, 'icon.svg'), 'utf8');

/* global OffscreenCanvas, Image */
/** Runs in the page. macOS icons have room around the tile; the others fill the whole square. */
async function draw(source, size, room) {
  const canvas = new OffscreenCanvas(size, size);
  const g = canvas.getContext('2d');
  const image = new Image();
  image.width = image.height = size;
  image.src = `data:image/svg+xml,${encodeURIComponent(source.replace('<svg ', `<svg width="${size}" height="${size}" `))}`;
  await image.decode();
  const margin = room ? (100 * size) / 1024 : 0;
  g.drawImage(image, margin, margin, size - 2 * margin, size - 2 * margin);
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
  return Array.from(bytes);
}

/** A Windows icon file: a directory, then the PNG files. */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, png }, i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(size % 256, at);
    head.writeUInt8(size % 256, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(png.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.png)]);
}

async function make() {
  const page = new BrowserWindow({ show: false }).webContents;
  await page.loadURL('data:text/html,<title>icons</title>');
  const png = async (size, room) => Buffer.from(await page.executeJavaScript(`(${draw})(${JSON.stringify(svg)}, ${size}, ${room})`));

  writeFileSync(join(build, 'icon.png'), await png(512, false));
  const images = [];
  for (const size of [16, 24, 32, 48, 64, 128, 256]) images.push({ size, png: await png(size, false) });
  writeFileSync(join(build, 'icon.ico'), ico(images));

  const set = join(mkdtempSync(join(tmpdir(), 'mqx-')), 'icon.iconset');
  execFileSync('mkdir', [set]);
  for (const size of [16, 32, 128, 256, 512]) {
    writeFileSync(join(set, `icon_${size}x${size}.png`), await png(size, true));
    writeFileSync(join(set, `icon_${size}x${size}@2x.png`), await png(size * 2, true));
  }
  execFileSync('iconutil', ['-c', 'icns', '-o', join(build, 'icon.icns'), set]);
}

app.dock?.hide();
app.whenReady().then(make).then(
  () => app.quit(),
  (e) => {
    console.error(e);
    app.exit(1);
  },
);
