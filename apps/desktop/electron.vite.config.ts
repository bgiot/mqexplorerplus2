import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

// Workspace packages are TypeScript sources: bundle them. ibmmq stays external (native addon, loaded at run time).
const workspace = ['@mqx/codepages', '@mqx/dump', '@mqx/engine', '@mqx/mq-core', '@mqx/mq-ibm', '@mqx/parser', '@mqx/pcf'];

export default defineConfig({
  main: {
    build: {
      externalizeDeps: { exclude: [...workspace, 'zod'] },
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          // Utility-process entry: one per MQ connection (ARC-010).
          'mq-worker': resolve(__dirname, 'src/mq-worker/index.ts'),
        },
      },
    },
  },
  preload: {
    build: {
      // Sandboxed preload (ARC-014): one self-contained CommonJS file, no external requires.
      externalizeDeps: false,
      rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } },
    },
  },
  renderer: {
    plugins: [react()],
  },
});
