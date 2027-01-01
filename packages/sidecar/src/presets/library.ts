// presets/library.ts: the presets the app can offer. Built-ins, the open talk's presets member
// and the personal library folder (<id>.sagepreset files) merged with their scope. The folder is
// user content, so it is read defensively: a symlinked folder is refused, and a file that is a
// symlink, not a regular file, over 64 KB, nested deeper than 16 or invalid is skipped with a note.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BUILTIN_PRESETS, parsePreset, presetCatalog, type Preset, type PresetScope } from '@sage/core';
import { platformDirs } from '../platform-dirs.ts';

export const PRESET_EXT = '.sagepreset';
export const MAX_PRESET_BYTES = 64 * 1024;
export const MAX_PRESET_DEPTH = 16;
const PRESET_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export type LibraryScope = PresetScope | 'library';
export interface PresetEntry { id: string; scope: LibraryScope; doc: Preset; path?: string }
export interface PresetListing { entries: PresetEntry[]; problems: string[]; notes: string[] }
export interface PresetLibraryOptions { library?: string; builtins?: readonly Preset[] }

type FileRead = { entry: PresetEntry; note?: undefined } | { entry?: undefined; note: string };

/** SAGE_PRESET_LIBRARY, else the platform's presets folder (next to the theme library). */
export function defaultPresetLibrary(env: Record<string, string | undefined> = process.env, home: string = os.homedir(), platform: NodeJS.Platform = process.platform): string {
  return env.SAGE_PRESET_LIBRARY || platformDirs(env, home, platform).presetLibrary;
}

/** True when v nests deeper than max (the top-level value is depth 1). */
function tooDeep(v: unknown, max: number): boolean {
  if (typeof v !== 'object' || v === null) return false;
  if (max <= 0) return true;
  return Object.values(v).some((child) => tooDeep(child, max - 1));
}

const inside = (dir: string, file: string) => path.dirname(file) === dir;

function parseFile(file: string, id: string): FileRead {
  const name = path.basename(file);
  let raw: unknown;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return { note: `${name}: skipped, ${(e as Error).message}` }; }
  if (tooDeep(raw, MAX_PRESET_DEPTH)) return { note: `${name}: skipped, nested deeper than ${MAX_PRESET_DEPTH}` };
  const { preset, problems } = parsePreset(raw);
  if (!preset) return { note: `${name}: skipped, ${problems.slice(0, 3).join('; ')}` };
  if (preset.id !== id) return { note: `${name}: skipped, id "${preset.id}" does not match the file name` };
  return { entry: { id, scope: 'library', doc: preset, path: file } };
}

/** One library file, checked before it is read. dir is the folder's realpath. */
function readLibraryFile(dir: string, name: string): FileRead {
  const file = path.join(dir, name);
  let st: fs.Stats;
  try { st = fs.lstatSync(file); } catch (e) { return { note: `${name}: skipped, ${(e as Error).message}` }; }
  if (st.isSymbolicLink()) return { note: `${name}: skipped, a symlink` };
  if (!st.isFile()) return { note: `${name}: skipped, not a regular file` };
  if (st.size > MAX_PRESET_BYTES) return { note: `${name}: skipped, larger than 64 KB` };
  if (!inside(dir, fs.realpathSync(file))) return { note: `${name}: skipped, outside the library folder` };
  return parseFile(file, name.slice(0, -PRESET_EXT.length));
}

export class PresetLibrary {
  readonly library: string;
  readonly builtins: readonly Preset[];

  constructor(opts: PresetLibraryOptions = {}) {
    this.library = opts.library ?? defaultPresetLibrary();
    this.builtins = opts.builtins ?? BUILTIN_PRESETS;
  }

  /** The folder's realpath, or null (with a note when it exists but is refused). */
  private folder(): { dir: string | null; notes: string[] } {
    let st: fs.Stats;
    try { st = fs.lstatSync(this.library); } catch { return { dir: null, notes: [] }; }
    if (st.isSymbolicLink()) return { dir: null, notes: [`${this.library}: the preset library folder is a symlink, refused`] };
    if (!st.isDirectory()) return { dir: null, notes: [`${this.library}: the preset library is not a folder, refused`] };
    return { dir: fs.realpathSync(this.library), notes: [] };
  }

  private libraryEntries(): { entries: PresetEntry[]; notes: string[] } {
    const { dir, notes } = this.folder();
    if (!dir) return { entries: [], notes };
    const reads = fs.readdirSync(dir).filter((n) => n.endsWith(PRESET_EXT)).sort().map((n) => readLibraryFile(dir, n));
    return { entries: reads.flatMap((r) => (r.entry ? [r.entry] : [])), notes: reads.flatMap((r) => (r.note ? [r.note] : [])) };
  }

  /** Built-in, then talk (talkRaw is the raw talk.json presets member), then library presets. */
  list(talkRaw: unknown): PresetListing {
    const talk = presetCatalog(talkRaw, []);
    const lib = this.libraryEntries();
    return {
      entries: [
        ...this.builtins.map((doc): PresetEntry => ({ id: doc.id, scope: 'builtin', doc })),
        ...[...talk.catalog].map(([id, e]): PresetEntry => ({ id, scope: 'talk', doc: e.doc })),
        ...lib.entries,
      ],
      problems: talk.problems,
      notes: lib.notes,
    };
  }

  get(id: string, scope: LibraryScope, talkRaw?: unknown): PresetEntry | null {
    if (scope === 'builtin') {
      const doc = this.builtins.find((b) => b.id === id);
      return doc ? { id, scope, doc } : null;
    }
    if (scope === 'talk') {
      const e = presetCatalog(talkRaw, []).catalog.get(id);
      return e ? { id, scope, doc: e.doc } : null;
    }
    if (!PRESET_ID.test(id)) return null;
    const { dir } = this.folder();
    return dir ? readLibraryFile(dir, `${id}${PRESET_EXT}`).entry ?? null : null;
  }
}
