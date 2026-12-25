#!/usr/bin/env node
// Checks that links and pictures between the pages of the built website lead somewhere, headings included, and that each
// page has what search engines need: its own title and description, its address, and a place in the sitemap.
//
// Usage: node scripts/check-website.mjs <folder> <path of the site on its host>

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const [folder, base] = process.argv.slice(2);
if (!folder || !base) throw new Error('Usage: node scripts/check-website.mjs <folder> <path of the site on its host>');

const host = 'https://site.invalid';
const pages = readdirSync(folder, { recursive: true }).filter((f) => f.endsWith('.html'));
const idsOf = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/gu)].map((m) => m[1]));
let links = 0;
const broken = [];
const problems = [];
const seen = new Map();
const sitemap = existsSync(join(folder, 'sitemap.xml')) ? readFileSync(join(folder, 'sitemap.xml'), 'utf8') : '';
for (const page of pages) {
  const html = readFileSync(join(folder, page), 'utf8');
  const address = `${host}${base}/${relative('.', page).split(sep).join('/')}`;
  for (const [what, pattern] of [
    ['title', /<title>([^<]+)<\/title>/u],
    ['description', /<meta name="description" content="([^"]+)"/u],
    ['address', /<link rel="canonical" href="([^"]+)"/u],
  ]) {
    const found = pattern.exec(html)?.[1];
    if (!found) problems.push(`${page}: no ${what}`);
    else if (seen.has(`${what} ${found}`)) problems.push(`${page}: the same ${what} as ${seen.get(`${what} ${found}`)}`);
    seen.set(`${what} ${found}`, page);
    if (what === 'address' && found && !sitemap.includes(`<loc>${found}</loc>`)) problems.push(`${page}: ${found} is not in the sitemap`);
  }
  for (const [, json] of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gu)) JSON.parse(json);
  for (const [, link] of html.matchAll(/\s(?:href|src)="([^"]+)"/gu)) {
    const url = new URL(link, address);
    if (url.origin !== host) continue;
    links++;
    const path = url.pathname.startsWith(`${base}/`) ? decodeURIComponent(url.pathname.slice(base.length + 1)) : undefined;
    const file = path !== undefined && join(folder, path === '' || path.endsWith('/') ? `${path}index.html` : path);
    const found = file && existsSync(file) && (!url.hash || idsOf(readFileSync(file, 'utf8')).has(decodeURIComponent(url.hash.slice(1))));
    if (!found) broken.push(`${page}: ${link}`);
  }
}
if (pages.length < 4 || broken.length > 0 || problems.length > 0) {
  console.error([`${pages.length} pages`, ...broken.map((b) => `Leads nowhere: ${b}`), ...problems].join('\n'));
  process.exit(1);
}
console.log(`${pages.length} pages, ${links} links: all fine`);
