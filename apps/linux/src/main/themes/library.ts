// Where the theme library lives (ThemeLibrary.standard / builtins in ThemeLibrary.swift): the
// user's themes in app.dirs.themeLibrary, the built-ins in the bundled plugin or the repository's
// skill. Also the engine's Manrope, so cards of themes that use it can show it.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { SidecarLocator, type LocatorInput } from '@sage/app-core/sidecar-locator';
import { BUILTIN_THEMES_PATH, REPO_BUILTIN_THEMES_PATH, ThemeLibrary, builtinThemeDirectory } from '@sage/app-core/theme-library';
import type { TrashFunction } from '@sage/app-core/platform';

export const ENGINE_MANROPE = 'packages/engine/src/manrope-latin.woff2';
const BUNDLED_MANROPE = 'manrope-latin.woff2';

/** The folder of built-in themes: the packaged app's plugin first (unless SAGE_REPO wins), else the repository. */
export function builtinCandidates(locator: LocatorInput): string[] {
  const out: string[] = [];
  if (locator.resources !== undefined && SidecarLocator.usesBundle(locator)) {
    out.push(join(locator.resources, 'sidecar', 'plugin', BUILTIN_THEMES_PATH));
  }
  const repo = SidecarLocator.repoRoot(locator);
  if (repo !== undefined) out.push(join(repo, REPO_BUILTIN_THEMES_PATH));
  return out;
}

export function standardLibrary(locator: LocatorInput, userDirectory: string, trash?: TrashFunction): ThemeLibrary {
  const builtinDirectory = builtinThemeDirectory(builtinCandidates(locator));
  return new ThemeLibrary({ userDirectory, ...(builtinDirectory ? { builtinDirectory } : {}), ...(trash ? { trash } : {}) });
}

/** talk.css's Manrope woff2, if this install has it. */
export function engineManrope(locator: LocatorInput): string | undefined {
  const candidates: string[] = [];
  if (locator.resources !== undefined) candidates.push(join(locator.resources, BUNDLED_MANROPE));
  const repo = SidecarLocator.repoRoot(locator);
  if (repo !== undefined) candidates.push(join(repo, ENGINE_MANROPE));
  return candidates.find((c) => existsSync(c));
}

/** A path the desktop opened (argv, a second instance) that is a theme package, not a talk. */
export function isThemePackage(path: string): boolean {
  return /\.talktheme\/?$/i.test(path);
}
