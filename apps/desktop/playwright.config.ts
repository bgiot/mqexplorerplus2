import { defineConfig } from '@playwright/test';

// End-to-end tests drive the built app (pnpm build first). See docs/development.md.
export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  timeout: 90_000,
  workers: 1,
  reporter: [['list']],
  outputDir: 'test-results',
});
