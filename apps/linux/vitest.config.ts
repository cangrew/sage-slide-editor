import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Tests may render renderer components, which use the automatic JSX runtime (tsconfig.web.json).
  esbuild: { jsx: 'automatic' },
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
  },
});
