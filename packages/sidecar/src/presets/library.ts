// presets/library.ts: the presets the app can offer. Built-ins, the open talk's presets member
// and the personal library folder (<id>.sagepreset files) merged with their scope. The folder is
// user content, so it is read defensively: a symlinked folder is refused, and a file that is a
// symlink, not a regular file, over 64 KB, nested deeper than 16 or invalid is skipped with a note.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BUILTIN_PRESETS, PRESET_ID, parsePreset, presetCatalog, type Preset } from '@sage/core';
import { platformDirs } from '../platform-dirs.ts';
import type { PresetWireScope } from '../protocol.ts';

export const PRESET_EXT = '.sagepreset';
export const MAX_PRESET_BYTES = 64 * 1024;
export const MAX_PRESET_DEPTH = 16;

export type LibraryScope = PresetWireScope;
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

const OPEN_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);
const message = (e: unknown) => (e as Error).message;

/** The file's text, read through one fd so the checks and the read see the same file. */
function readBounded(file: string): { text: string } | { why: string } {
  const fd = fs.openSync(file, OPEN_FLAGS);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return { why: 'not a regular file' };
    if (st.size > MAX_PRESET_BYTES) return { why: 'larger than 64 KB' };
    const buf = Buffer.alloc(MAX_PRESET_BYTES + 1);
    let n = 0;
    for (let got = 1; got > 0 && n < buf.length; n += got) got = fs.readSync(fd, buf, n, buf.length - n, n);
    return n > MAX_PRESET_BYTES ? { why: 'larger than 64 KB' } : { text: buf.toString('utf8', 0, n) };
  } finally { fs.closeSync(fd); }
}

function parseText(text: string, file: string, id: string): string | PresetEntry {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (e) { return message(e); }
  if (tooDeep(raw, MAX_PRESET_DEPTH)) return `nested deeper than ${MAX_PRESET_DEPTH}`;
  const { preset, problems } = parsePreset(raw);
  if (!preset) return problems.slice(0, 3).join('; ');
  if (preset.id !== id) return `id "${preset.id}" does not match the file name`;
  return { id, scope: 'library', doc: preset, path: file };
}

/** One library file: lstat for clear notes, then the fd checks in readBounded are authoritative. */
function readLibraryFile(dir: string, name: string): FileRead {
  const file = path.join(dir, name);
  const skip = (why: string): FileRead => ({ note: `${name}: skipped, ${why}` });
  try {
    const st = fs.lstatSync(file);
    if (st.isSymbolicLink()) return skip('a symlink');
    if (!st.isFile()) return skip('not a regular file');
    if (!inside(dir, fs.realpathSync(file))) return skip('outside the library folder');
    const read = readBounded(file);
    if ('why' in read) return skip(read.why);
    const r = parseText(read.text, file, name.slice(0, -PRESET_EXT.length));
    return typeof r === 'string' ? skip(r) : { entry: r };
  } catch (e) { return skip(message(e)); }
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
    try { return { dir: fs.realpathSync(this.library), notes: [] }; } catch (e) { return { dir: null, notes: [this.unreadable(e)] }; }
  }

  private unreadable(e: unknown): string { return `${this.library}: the preset library folder could not be read, ${message(e)}`; }

  private libraryEntries(): { entries: PresetEntry[]; notes: string[] } {
    const { dir, notes } = this.folder();
    if (!dir) return { entries: [], notes };
    let names: string[];
    try { names = fs.readdirSync(dir); } catch (e) { return { entries: [], notes: [this.unreadable(e)] }; }
    const reads = names.filter((n) => n.endsWith(PRESET_EXT)).sort().map((n) => readLibraryFile(dir, n));
    return { entries: reads.flatMap((r) => (r.entry ? [r.entry] : [])), notes: reads.flatMap((r) => (r.note ? [r.note] : [])) };
  }

  /** Built-in, then talk (talkRaw is the raw talk.json presets member), then library presets. */
  list(talkRaw: unknown): PresetListing {
    // Against the built-ins so shadowing is noted. A shadowing talk entry keeps its built-in's place.
    const talk = presetCatalog(talkRaw, this.builtins);
    const lib = this.libraryEntries();
    const talkEntries = [...talk.catalog].filter(([, e]) => e.scope === 'talk');
    return {
      entries: [
        ...this.builtins.map((doc): PresetEntry => ({ id: doc.id, scope: 'builtin', doc })),
        ...talkEntries.map(([id, e]): PresetEntry => ({ id, scope: 'talk', doc: e.doc })),
        ...lib.entries,
      ],
      problems: talk.problems,
      notes: [...talk.notes, ...lib.notes],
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
    if (scope !== 'library' || !PRESET_ID.test(id)) return null;
    const { dir } = this.folder();
    const name = `${id}${PRESET_EXT}`;
    // Only an exact name from readdir, as list() sees it (a case-insensitive disk would open Zoom for zoom).
    try { if (!dir || !fs.readdirSync(dir).includes(name)) return null; } catch { return null; }
    return readLibraryFile(dir, name).entry ?? null;
  }
}
