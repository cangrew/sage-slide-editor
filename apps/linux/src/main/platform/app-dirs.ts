// The per-user folders the app and its sidecar share. They come from the sidecar's own
// platformDirs (XDG on Linux) so both sides always agree; the app also exports them to the
// sidecar's environment explicitly, so a packaged sidecar never guesses differently.
import { platformDirs } from '@sage/sidecar/src/platform-dirs.ts';

export interface AppDirs {
  appSupport: string;
  caches: string;
  themeLibrary: string;
  presetLibrary: string;
  fontCache: string;
  browsers: string;
}

type Env = Readonly<Record<string, string | undefined>>;

export function appDirs(env: Env, home: string, platform: NodeJS.Platform = process.platform): AppDirs {
  const d = platformDirs({ ...env }, home, platform);
  const appSupport = env['SAGE_APP_SUPPORT'] || d.appSupport;
  return {
    appSupport,
    caches: d.caches,
    themeLibrary: env['SAGE_THEME_LIBRARY'] || d.themeLibrary,
    presetLibrary: env['SAGE_PRESET_LIBRARY'] || d.presetLibrary,
    fontCache: env['SAGE_FONT_CACHE'] || `${d.caches}/fonts`,
    browsers: env['PLAYWRIGHT_BROWSERS_PATH'] || `${appSupport}/ms-playwright`,
  };
}

/** The environment the sidecar runs with: the app's, plus the shared folders pinned. */
export function sidecarEnvironment(env: Env, dirs: AppDirs, bundled: boolean): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined) out[k] = v;
  // Electron's own variables would make a child `node` behave like Electron.
  delete out['ELECTRON_RUN_AS_NODE'];
  delete out['NODE_OPTIONS'];
  out['SAGE_APP_SUPPORT'] = dirs.appSupport;
  out['SAGE_THEME_LIBRARY'] = dirs.themeLibrary;
  out['SAGE_PRESET_LIBRARY'] = dirs.presetLibrary;
  out['SAGE_FONT_CACHE'] = dirs.fontCache;
  // In development the repository's tests use Playwright's default cache; only the packaged
  // app downloads into its own folder.
  if (bundled) out['PLAYWRIGHT_BROWSERS_PATH'] = dirs.browsers;
  return out;
}
