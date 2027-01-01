import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { GUIDE, WEBSITE } from './website.ts';

it('links to pages that the website makes from docs/user-guide (NFR-042)', () => {
  for (const address of Object.values(GUIDE)) {
    const page = address.slice(`${WEBSITE}/user-guide/`.length);
    const source = page === '' ? 'README.md' : page.replace(/\.html$/u, '.md');
    expect(existsSync(join(import.meta.dirname, '../../../../docs/user-guide', source)), address).toBe(true);
  }
});
