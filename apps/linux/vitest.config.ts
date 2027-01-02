import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Renderer views render in tests (motion-views.test.ts) with React's automatic runtime, as in the app.
  esbuild: { jsx: 'automatic' },
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
  },
});
