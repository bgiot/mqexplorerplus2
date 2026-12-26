import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        // Needs a queue manager and an IBM MQ client: see docs/development.md.
        test: {
          name: 'integration',
          env: { MQCCSID: '1208' }, // as the app sets it (ARC-025)
          include: ['packages/*/test/**/*.int.test.ts', 'apps/cli/test/**/*.int.test.ts'],
          environment: 'node',
          testTimeout: 60_000,
          hookTimeout: 120_000,
          fileParallelism: false,
        },
      },
    ],
  },
});
