// presets/library.ts: the presets the app can offer. Built-ins, the open talk's presets member
// and the personal library folder (<id>.sagepreset files) merged with their scope. The folder is
// user content, so it is read defensively: a symlinked folder is refused, and a file that is a
// symlink, not a regular file, over 64 KB, nested deeper than 16 or invalid is skipped with a note.
// Writes go only into that folder, atomically (a temp file, then rename). Import and export take and
// return text: the sidecar never opens a path given over RPC, the main process owns those files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BUILTIN_PRESETS, PRESET_ID, parsePreset, presetCatalog, type Preset } from '@sage/core';
import { platformDirs } from '../platform-dirs.ts';
import { MAX_PRESET_ID, type PresetWireScope } from '../protocol.ts';

export const PRESET_EXT = '.sagepreset';
export const MAX_PRESET_BYTES = 64 * 1024;
export const MAX_PRESET_DEPTH = 16;
/** The longest file name a write attempts (NAME_MAX on common filesystems). */
const MAX_NAME_BYTES = 255;

export type LibraryScope = PresetWireScope;
export interface PresetEntry { id: string; scope: LibraryScope; doc: Preset; path?: string }
export interface PresetListing { entries: PresetEntry[]; problems: string[]; notes: string[] }
export interface PresetLibraryOptions { library?: string; builtins?: readonly Preset[] }

/** A refused write; problems carries parsePreset's findings when the doc is invalid. */
export class PresetWriteError extends Error {
  constructor(message: string, readonly problems: string[] = []) { super(message); this.name = 'PresetWriteError'; }
}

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

/** A preset from text, or why not (with parsePreset's problems). */
function parseDoc(text: string): Preset | { why: string; problems: string[] } {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (e) { return { why: message(e), problems: [] }; }
  if (tooDeep(raw, MAX_PRESET_DEPTH)) return { why: `nested deeper than ${MAX_PRESET_DEPTH}`, problems: [] };
  const { preset, problems } = parsePreset(raw);
  return preset ?? { why: problems.slice(0, 3).join('; '), problems };
}

function parseText(text: string, file: string, id: string): string | PresetEntry {
  const preset = parseDoc(text);
  if ('why' in preset) return preset.why;
  if (preset.id !== id) return `id "${preset.id}" does not match the file name`;
  return { id, scope: 'library', doc: preset, path: file };
}

/** The canonical file text of a preset: 2-space JSON in schema key order, with a final newline. */
export const canonical = (doc: Preset) => `${JSON.stringify(doc, null, 2)}\n`;

/** Raised when replace is false and the file appeared after the id check. */
class IdTakenError extends PresetWriteError {}

/** Writes text to dir/name through a fresh temp file in dir, so no reader sees a partial file. It is
 * published by a rename, or with replace false by a link, which fails rather than replace a file. */
function writeAtomic(dir: string, name: string, text: string, replace: boolean): string {
  const file = path.join(dir, name);
  const tmp = path.join(dir, `.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`);
  const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), 0o644);
  try {
    try {
      const buf = Buffer.from(text, 'utf8');
      for (let n = 0; n < buf.length;) n += fs.writeSync(fd, buf, n, buf.length - n);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    if (replace) fs.renameSync(tmp, file);
    else publishNew(tmp, file);
    return file;
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

function publishNew(tmp: string, file: string): void {
  try { fs.linkSync(tmp, file); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new IdTakenError(`a library preset "${path.basename(file, PRESET_EXT)}" already exists`);
    throw e;
  }
  fs.rmSync(tmp, { force: true });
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

  /** The folder's realpath for a write, creating it when missing; a refused folder throws. */
  private writableFolder(): string {
    if (!this.exists()) {
      try { fs.mkdirSync(this.library, { recursive: true }); } catch (e) { throw new PresetWriteError(this.unreadable(e)); }
    }
    const { dir, notes } = this.folder();
    if (!dir) throw new PresetWriteError(notes[0] ?? `${this.library}: the preset library folder is missing`);
    return dir;
  }

  /** True when the library path exists as anything, a dangling symlink included. */
  private exists(): boolean {
    try { fs.lstatSync(this.library); return true; } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw new PresetWriteError(this.unreadable(e));
    }
  }

  /** Ids a new preset may not take: the folder's and the built-ins'. */
  private takenForWrite(dir: string): Set<string> {
    return new Set([...this.takenIds(dir), ...this.builtins.map((b) => b.id)]);
  }

  /** Ids in the folder, lowercased so a case-insensitive disk cannot hide a clash. */
  private takenIds(dir: string): Set<string> {
    const names = fs.readdirSync(dir).map((n) => n.toLowerCase()).filter((n) => n.endsWith(PRESET_EXT));
    return new Set(names.map((n) => n.slice(0, -PRESET_EXT.length)));
  }

  /** Writes doc as <id>.sagepreset; replace false refuses an id that is already in the library. */
  save(raw: unknown, replace: boolean): PresetEntry {
    const { preset, problems } = parsePreset(raw);
    if (!preset) throw new PresetWriteError(`invalid preset: ${problems.slice(0, 3).join('; ')}`, problems);
    const text = canonical(preset);
    if (Buffer.byteLength(text, 'utf8') > MAX_PRESET_BYTES) throw new PresetWriteError('the preset is larger than 64 KB');
    const name = `${preset.id}${PRESET_EXT}`;
    if (Buffer.byteLength(name, 'utf8') > MAX_NAME_BYTES) throw new PresetWriteError(`the preset id "${preset.id}" is too long`);
    const dir = this.writableFolder();
    if (!replace && this.takenForWrite(dir).has(preset.id)) throw new PresetWriteError(`a library preset "${preset.id}" already exists`);
    const file = writeAtomic(dir, name, text, replace);
    return { id: preset.id, scope: 'library', doc: preset, path: file };
  }

  /** Imports preset text into the library (capped like a library file); a clashing id becomes id-2, id-3 and so on,
   * refused when that rename would pass MAX_PRESET_ID, since list and get could not then reach it. */
  importText(text: string): PresetEntry {
    if (Buffer.byteLength(text, 'utf8') > MAX_PRESET_BYTES) throw new PresetWriteError('the preset is larger than 64 KB');
    const doc = parseDoc(text);
    if ('why' in doc) throw new PresetWriteError(`invalid preset: ${doc.why}`, doc.problems);
    const taken = this.takenForWrite(this.writableFolder());
    for (let n = 1; ; n++) {
      const id = n === 1 ? doc.id : `${doc.id}-${n}`;
      if (taken.has(id)) continue;
      if (n > 1 && id.length > MAX_PRESET_ID) throw new PresetWriteError(`the preset id "${id}" is too long`);
      try { return this.save({ ...doc, id }, false); } catch (e) {
        if (!(e instanceof IdTakenError)) throw e;
      }
    }
  }

  /** The canonical JSON of a preset, or null when there is none with that id and scope. */
  exportText(id: string, scope: LibraryScope, talkRaw?: unknown): string | null {
    const e = this.get(id, scope, talkRaw);
    return e ? canonical(e.doc) : null;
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
