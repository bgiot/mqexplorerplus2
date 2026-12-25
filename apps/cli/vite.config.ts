import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

/** The app and the command line are released together, so they have one version. */
const { version } = JSON.parse(readFileSync(resolve(import.meta.dirname, '../desktop/package.json'), 'utf8')) as { version: string };

// Workspace packages are TypeScript sources: bundle them. ibmmq stays external (native addon, loaded at run time).
export default defineConfig({
  root: import.meta.dirname,
  define: { MQX_VERSION: JSON.stringify(version) },
  ssr: { noExternal: [/^@mqx\//u], external: ['ibmmq'] },
  build: {
    ssr: true,
    target: 'node24',
    outDir: 'out',
    rollupOptions: { input: { mqx: resolve(import.meta.dirname, 'src/mqx.ts'), run: resolve(import.meta.dirname, 'src/run.ts') } },
  },
});
