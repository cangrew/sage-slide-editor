// The renderer is browser code: in `pnpm dev` Vite turns a Node built-in into a stub that throws
// on first use, which blanks the whole window, while the production bundle hides the mistake. So
// bundle every renderer and preload entry for the browser here, and fail on any Node import.
import { build } from 'esbuild';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..');

async function nodeImports(entry: string): Promise<string[]> {
  // Preloads may import electron (Electron provides it); the renderer may not, like any Node module.
  const external = entry.startsWith('src/preload/') ? ['electron'] : [];
  const result = await build({
    entryPoints: [resolve(ROOT, entry)],
    bundle: true,
    write: false,
    // CSS imports need an output folder even when nothing is written.
    outdir: resolve(ROOT, 'out', 'renderer-imports-check'),
    loader: { '.svg': 'file', '.png': 'file', '.woff2': 'file' },
    platform: 'browser',
    format: 'esm',
    jsx: 'automatic',
    logLevel: 'silent',
    external,
  }).catch((e: { errors?: { text: string; location?: { file: string; line: number } | null }[] }) => ({ errors: e.errors ?? [] }));
  return result.errors.map((e) => `${e.location?.file ?? '?'}:${e.location?.line ?? 0}: ${e.text}`);
}

describe('browser bundles', () => {
  it.each(['src/renderer/src/main.tsx', 'src/renderer/src/animations/AnimationPane.tsx',
    'src/renderer/src/animations/PresetEditor.tsx', 'src/preload/app.ts', 'src/preload/film.ts'])(
    '%s pulls in no Node modules',
    async (entry) => {
      expect(await nodeImports(entry)).toStrictEqual([]);
    },
    60_000,
  );
});
