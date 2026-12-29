// The theme library on disk (port of ThemeLibrary.swift): the built-in themes (read-only, in the
// skill the app bundles) and the user's (a folder the app injects, `SAGE_THEME_LIBRARY` by
// default, the same folder the sidecar saves Claude's themes to). Each theme is a `.talktheme`
// folder named after its id. A user theme with a built-in's id shadows the built-in.

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tryDecode } from './json.ts';
import type { TrashFunction } from './platform.ts';
import { THEME_FILE_EXTENSION, THEME_FORMAT, themeSchema, type Theme } from './theme-protocol.ts';

export interface ThemeEntry {
  readonly theme: Theme;
  /** The .talktheme folder. */
  readonly path: string;
  readonly builtin: boolean;
  readonly id: string;
}

export type LibraryErrorKind = 'notATheme' | 'builtin';

export class LibraryError extends Error {
  readonly kind: LibraryErrorKind;
  constructor(kind: LibraryErrorKind, detail: string) {
    super(kind === 'notATheme' ? `This is not a SAGE theme: ${detail}` : `“${detail}” is a built-in theme; duplicate it to change it.`);
    this.name = 'LibraryError';
    this.kind = kind;
  }
}

/** Where the themes live inside a bundled plugin. */
export const BUILTIN_THEMES_PATH = 'skills/academic-talk-film/assets/themes';
/** Where they live in the repository. */
export const REPO_BUILTIN_THEMES_PATH = 'skill/academic-talk-film/assets/themes';

const MAX_SLUG_LENGTH = 63;
const MAX_ID_SEARCH = 10_000;
const nameCollator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** The user's theme folder: `SAGE_THEME_LIBRARY` if set, else `<appDataDir>/SAGE Talk/Themes`. */
export function userThemeDirectory(env: Readonly<Record<string, string | undefined>>, appDataDir: string): string {
  const custom = env['SAGE_THEME_LIBRARY'];
  return custom ? custom : join(appDataDir, 'SAGE Talk', 'Themes');
}

/** The first candidate folder that holds the built-in themes (sage.talktheme is the marker). */
export function builtinThemeDirectory(candidates: readonly string[]): string | undefined {
  return candidates.find((c) => existsSync(join(c, `sage.${THEME_FILE_EXTENSION}`, 'theme.json')));
}

/** Lowercase letters, digits and "-" (the theme.json id rule). */
export function themeSlug(name: string): string {
  const folded = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  let out = '';
  let dash = false;
  for (const ch of folded) {
    if (/^[a-z0-9]$/.test(ch)) {
      out += ch;
      dash = false;
    } else if (!dash && out !== '') {
      out += '-';
      dash = true;
    }
  }
  out = out.replace(/-+$/, '');
  return out === '' ? 'theme' : out.slice(0, MAX_SLUG_LENGTH);
}

/** Reads and checks a package's theme.json. */
export function readTheme(packagePath: string): Theme {
  let text: string;
  try {
    text = readFileSync(join(packagePath, 'theme.json'), 'utf8');
  } catch {
    throw new LibraryError('notATheme', 'it has no readable theme.json');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new LibraryError('notATheme', `theme.json does not decode (${(e as Error).message})`);
  }
  const format = (raw as { format?: unknown } | null)?.format;
  if (typeof format === 'string' && format !== THEME_FORMAT) {
    throw new LibraryError('notATheme', `its format is ${format}, not ${THEME_FORMAT}`);
  }
  const theme = tryDecode(themeSchema, raw);
  if (!theme) throw new LibraryError('notATheme', 'theme.json does not decode (it is missing members or has the wrong types)');
  return theme;
}

function sortedKeys(_key: string, v: unknown): unknown {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return v;
  const src = v as Record<string, unknown>;
  return Object.fromEntries(Object.keys(src).sort().map((k) => [k, src[k]]));
}

/** Rewrites theme.json only (the sidecar's theme.save regenerates theme.css and fonts/). */
export function writeTheme(theme: Theme, packagePath: string): void {
  const file = join(packagePath, 'theme.json');
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(theme, sortedKeys, 2)}\n`);
  renameSync(tmp, file);
}

function scan(dir: string | undefined, builtin: boolean): ThemeEntry[] {
  if (!dir) return [];
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const entries: ThemeEntry[] = [];
  for (const name of names.filter((n) => n.endsWith(`.${THEME_FILE_EXTENSION}`)).sort()) {
    const path = join(dir, name);
    try {
      const theme = readTheme(path);
      entries.push({ theme, path, builtin, id: theme.id });
    } catch {
      // not a theme: skipped
    }
  }
  return entries;
}

export interface ThemeLibraryOptions {
  userDirectory: string;
  builtinDirectory?: string;
  /** Delete moves to the trash; without it a theme is removed for good (tests). */
  trash?: TrashFunction;
}

export class ThemeLibrary {
  readonly userDirectory: string;
  readonly builtinDirectory: string | undefined;
  private readonly trash: TrashFunction | undefined;

  constructor(options: ThemeLibraryOptions) {
    this.userDirectory = options.userDirectory;
    this.builtinDirectory = options.builtinDirectory;
    this.trash = options.trash;
  }

  /** Built-ins first (SAGE leading), then the user's themes by name. */
  entries(): ThemeEntry[] {
    const user = scan(this.userDirectory, false);
    const shadowed = new Set(user.map((e) => e.id));
    const rank = (e: ThemeEntry) => (e.id === 'sage' ? 0 : 1);
    const builtins = scan(this.builtinDirectory, true)
      .filter((e) => !shadowed.has(e.id))
      .sort((a, b) => rank(a) - rank(b) || (a.theme.name < b.theme.name ? -1 : a.theme.name > b.theme.name ? 1 : 0));
    return [...builtins, ...user.sort((a, b) => nameCollator.compare(a.theme.name, b.theme.name))];
  }

  /** The package a user theme with this id lives in. */
  userPath(id: string): string {
    return join(this.userDirectory, `${id}.${THEME_FILE_EXTENSION}`);
  }

  /** `base`, or `base-2`, `base-3`... so that no library theme has it. */
  uniqueID(base: string): string {
    const taken = new Set(this.entries().map((e) => e.id));
    const stem = themeSlug(base);
    if (!taken.has(stem)) return stem;
    for (let n = 2; n < MAX_ID_SEARCH; n++) {
      if (!taken.has(`${stem}-${n}`)) return `${stem}-${n}`;
    }
    throw new Error(`no free id for ${stem}`);
  }

  /**
   * Copies a package into the user folder. A theme whose id is already in the library is
   * imported under a new id (and " 2" added to its name) unless `replace` is set.
   */
  importPackage(source: string, options: { replace?: boolean } = {}): ThemeEntry {
    const read = readTheme(source);
    let theme = read;
    if (!options.replace && this.entries().some((e) => e.id === read.id)) {
      const id = this.uniqueID(read.id);
      theme = { ...read, id, name: `${read.name} ${id.split('-').at(-1) ?? '2'}` };
    }
    const dest = this.userPath(theme.id);
    if (resolve(dest) === resolve(source)) return { theme, path: dest, builtin: false, id: theme.id };
    mkdirSync(this.userDirectory, { recursive: true });
    rmSync(dest, { recursive: true, force: true });
    cpSync(source, dest, { recursive: true });
    writeTheme(theme, dest);
    return { theme, path: dest, builtin: false, id: theme.id };
  }

  /** A copy of any theme (a built-in included) in the user folder, named "<name> Copy". */
  duplicate(entry: ThemeEntry, name?: string): ThemeEntry {
    const newName = name ?? `${entry.theme.name} Copy`;
    const id = this.uniqueID(newName);
    const theme: Theme = { ...entry.theme, name: newName, id };
    mkdirSync(this.userDirectory, { recursive: true });
    const dest = this.userPath(id);
    cpSync(entry.path, dest, { recursive: true });
    writeTheme(theme, dest);
    return { theme, path: dest, builtin: false, id };
  }

  /** Moves a user theme to the trash (built-ins cannot be deleted). */
  async delete(entry: ThemeEntry): Promise<void> {
    if (entry.builtin) throw new LibraryError('builtin', entry.theme.name);
    if (this.trash) {
      try {
        await this.trash(entry.path);
        return;
      } catch {
        // fall through to removing it
      }
    }
    rmSync(entry.path, { recursive: true, force: true });
  }
}
