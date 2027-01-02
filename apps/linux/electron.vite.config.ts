// Three builds: the main process (Node), the preloads, and the React renderer. Workspace
// packages (@sage/app-core) ship TypeScript sources, so they are bundled, never externalized.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

const BUNDLED = ['@sage/app-core', '@sage/core', '@sage/sidecar'];
const __dirname = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  main: {
    build: {
      externalizeDeps: { exclude: BUNDLED },
      rollupOptions: { input: { index: resolve(__dirname, 'src/main/index.ts') } },
    },
  },
  preload: {
    build: {
      externalizeDeps: { exclude: BUNDLED },
      rollupOptions: {
        input: { app: resolve(__dirname, 'src/preload/app.ts'), film: resolve(__dirname, 'src/preload/film.ts') },
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    build: { rollupOptions: { input: { index: resolve(__dirname, 'src/renderer/index.html') } } },
    plugins: [react()],
  },
});
