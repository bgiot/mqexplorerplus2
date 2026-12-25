// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

const NODE_BUILTINS = ['node:*', 'fs', 'path', 'os', 'net', 'child_process', 'worker_threads'];

/** Layer rules from the electron-architecture skill (ARC-001, ARC-010). */
function restrict(...groups) {
  return {
    'no-restricted-imports': ['error', { patterns: groups.map(({ group, message }) => ({ group, message })) }],
  };
}

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/out/**', '**/dist/**', '**/coverage/**', '**/test-results/**', 'apps/desktop/resources/**', 'apps/desktop/release/**'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    languageOptions: { ecmaVersion: 2023, sourceType: 'module' },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['scripts/**/*.mjs', 'apps/desktop/scripts/*.mjs', 'native/**/*.mjs', '*.config.{js,ts}', 'apps/desktop/*.config.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    // Pure packages: no Electron, React, ibmmq or Node I/O (ARC-001).
    files: ['packages/{pcf,mq-core,codepages,dump,parser}/src/**/*.ts'],
    rules: restrict(
      { group: ['electron', 'react', 'react-dom', 'ibmmq', '@mqx/mq-ibm'], message: 'Pure package: see ARC-001.' },
      { group: NODE_BUILTINS, message: 'Pure package: no Node I/O (ARC-001).' },
    ),
  },
  {
    files: ['packages/engine/src/**/*.ts'],
    languageOptions: { globals: globals.node },
    rules: restrict({ group: ['electron', 'react', 'react-dom', 'ibmmq', '@mqx/mq-ibm'], message: 'Shared by the app and mqx: no Electron, and no MQ calls.' }),
  },
  {
    files: ['apps/cli/**/*.ts'],
    languageOptions: { globals: globals.node },
    rules: restrict({ group: ['electron', 'react', 'react-dom', 'ibmmq'], message: 'mqx has no window (CLI-001), and calls MQ through mq-ibm.' }),
  },
  {
    files: ['packages/mq-ibm/**/*.ts'],
    languageOptions: { globals: globals.node },
    rules: restrict({ group: ['electron', 'react', 'react-dom'], message: 'mq-ibm runs in the MQ worker and in mqx.' }),
  },
  {
    files: ['apps/desktop/src/main/**/*.ts'],
    languageOptions: { globals: globals.node },
    rules: restrict({ group: ['ibmmq', '@mqx/mq-ibm', 'react', 'react-dom'], message: 'MQ calls run only in MQ workers (ARC-010).' }),
  },
  {
    files: ['apps/desktop/src/mq-worker/**/*.ts'],
    languageOptions: { globals: globals.node },
    rules: restrict({ group: ['electron', 'react', 'react-dom'], message: 'The MQ worker has no UI and no Electron main APIs.' }),
  },
  {
    files: ['apps/desktop/src/preload/**/*.ts'],
    rules: restrict(
      { group: ['ibmmq', '@mqx/mq-ibm', 'react', 'react-dom'], message: 'Preload exposes a narrow API only.' },
      { group: NODE_BUILTINS, message: 'Sandboxed preload: no Node built-ins.' },
    ),
  },
  {
    files: ['apps/desktop/src/renderer/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      ...restrict(
        { group: ['electron', 'ibmmq', '@mqx/mq-ibm'], message: 'The renderer talks only to window.mqx.' },
        { group: NODE_BUILTINS, message: 'The renderer has no Node access.' },
      ),
    },
  },
  {
    files: ['**/*.test.ts', '**/test/**/*.ts'],
    languageOptions: { globals: globals.node },
    rules: { 'no-restricted-imports': 'off' },
  },
);
