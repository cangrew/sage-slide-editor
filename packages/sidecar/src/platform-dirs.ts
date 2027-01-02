// platform-dirs.ts: where the app keeps its per-user files on each platform. macOS keeps the
// Library folders it always used; Linux (and anything else) follows the XDG base directory
// spec. Every caller still lets its own environment override (SAGE_APP_SUPPORT, ...) win.
import os from 'node:os';
import path from 'node:path';

export const BUNDLE_ID = 'io.sagelab.talk';

export interface PlatformDirs {
  /** Application data (downloaded browsers, ...). */
  appSupport: string;
  /** Re-creatable caches (fonts, thumbnails of legacy decks). */
  caches: string;
  /** The user's theme library (user content, never a cache). */
  themeLibrary: string;
  /** The user's personal preset library (user content, next to the themes). */
  presetLibrary: string;
  /** Playwright's own default download cache (development browser lookup). */
  playwrightCache: string;
}

type Env = Record<string, string | undefined>;

/** An absolute XDG variable, or the fallback (the spec ignores relative values). */
function xdg(env: Env, name: string, fallback: string): string {
  const v = env[name];
  return v && path.isAbsolute(v) ? v : fallback;
}

export function platformDirs(env: Env = process.env, home: string = os.homedir(), platform: NodeJS.Platform = process.platform): PlatformDirs {
  if (platform === 'darwin') {
    return {
      appSupport: path.join(home, 'Library', 'Application Support', BUNDLE_ID),
      caches: path.join(home, 'Library', 'Caches', BUNDLE_ID),
      themeLibrary: path.join(home, 'Library', 'Application Support', 'SAGE Talk', 'Themes'),
      presetLibrary: path.join(home, 'Library', 'Application Support', 'SAGE Talk', 'Presets'),
      playwrightCache: path.join(home, 'Library', 'Caches', 'ms-playwright'),
    };
  }
  const data = xdg(env, 'XDG_DATA_HOME', path.join(home, '.local', 'share'));
  const cache = xdg(env, 'XDG_CACHE_HOME', path.join(home, '.cache'));
  return {
    appSupport: path.join(data, BUNDLE_ID),
    caches: path.join(cache, BUNDLE_ID),
    themeLibrary: path.join(data, 'sage-talk', 'themes'),
    presetLibrary: path.join(data, 'sage-talk', 'presets'),
    playwrightCache: path.join(cache, 'ms-playwright'),
  };
}
