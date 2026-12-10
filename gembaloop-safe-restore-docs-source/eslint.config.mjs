import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

const config = [
  { ignores: ['.next/**', 'node_modules/**', 'public/**', '.build/**', 'test-results/**', 'playwright-report/**', 'next-env.d.ts', 'coverage/**', '.pnpm-store/**', '.playwright/**', '.playwright-mcp/**', 'tests/e2e/flows/**'] },
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
      'no-console': ['error', { allow: ['log', 'warn', 'error'] }],
      // Two deliberate patterns in this code base: (1) hydrating UI preferences / drafts from localStorage after mount
      // (must not run during server render), (2) resetting a dialog's form when its target record changes.
      'react-hooks/set-state-in-effect': 'off',
      // Full page loads are intentional when crossing shells (login → /app, logout, demo reset): they drop all in-memory state.
      '@next/next/no-location-assign-relative-destination': 'off',
    },
  },
  {
    // The isomorphic core must never import server-only or browser-only modules.
    files: ['src/core/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['node:*', 'fs', 'path', 'pg', 'sharp', 'next/*', '@/server/*', '@/client/*', 'react'], message: 'src/core is shared by the server and the browser demo: keep it runtime-neutral.' }] }],
    },
  },
];

export default config;
