// The personal preset library (Direct Building B6.9): save to and copy from the library, delete,
// import and export. The main process owns every file: import reads the picked file and sends its
// text, export writes the text presets.export returns, and delete trashes only a path inside the library.
import { constants, lstat, open, realpath, writeFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, relative } from 'node:path';
import { describeEditError } from '@sage/app-core/fonts';
import { MAX_PRESET_TEXT, presetService, type PresetService } from '@sage/app-core/preset-protocol';
import type { App } from '../app.ts';
import { copyToTalk } from './animations-controller.ts';

export interface PresetDialogs {
  /** The .sagepreset file to import, or undefined when cancelled. */
  chooseImport(): Promise<string | undefined>;
  /** Where to write filename (<id>.sagepreset), or undefined when cancelled. */
  chooseExport(filename: string): Promise<string | undefined>;
}

export interface PresetLibraryDeps {
  dialogs: PresetDialogs;
  /** dirs.presetLibrary: nothing outside it is ever trashed. */
  libraryDir(): string;
  trash(path: string): Promise<void>;
  /** Reloads the catalog after the library or talk presets change. */
  reload(): Promise<void>;
}

class LibraryError extends Error {}

export function installPresetLibrary(app: App, deps: PresetLibraryDeps): void {
  const say = (status: string | null) => app.store.patch('animations', { status });
  /** Runs an action with the sidecar; its result (null when cancelled) or failure goes to the status line. */
  const act = <T>(fn: (m: T, service: PresetService) => Promise<string | null>, reloads = true) => async (m: T) => {
    try {
      const client = app.sidecar.current?.client;
      if (!client) throw new LibraryError('The sidecar is not running.');
      const done = await fn(m, presetService(client));
      if (done === null) return;
      if (reloads) await deps.reload(); // catalog.load clears the status line, so say the result after it
      say(done);
    } catch (e) {
      say(describeEditError(e));
    }
  };
  app.commands
    .on('preset.saveToLibrary', act(async (m, s) => {
      if (m.scope === 'builtin' || (await isBuiltinId(s, m.id))) {
        // Every built-in id is reserved in the library (a talk preset may shadow one), so a copy goes
        // through import and takes a free id; replace never applies to it.
        const r = await s.importPreset({ text: (await s.exportPreset({ id: m.id, scope: m.scope })).text });
        return `Saved ${m.id} to the library as ${r.id}.`;
      }
      const { doc } = await s.getPreset({ id: m.id, scope: m.scope });
      const r = await s.savePreset({ doc, replace: m.replace ?? false });
      return `Saved ${r.id} to the library.`;
    }))
    .on('preset.copyToTalk', act((m) => copyToTalk(app, m.id, m.scope)))
    .on('preset.delete', act(async (m, s) => {
      if (m.scope !== 'library') throw new LibraryError('Only library presets can be deleted.');
      const entry = (await s.listPresets()).presets.find((p) => p.scope === 'library' && p.id === m.id);
      if (!entry?.path) throw new LibraryError(`There is no library preset ${m.id}.`);
      await deps.trash(await insideLibrary(entry.path, m.id, deps.libraryDir()));
      return `Moved ${m.id} to the Trash.`;
    }))
    .on('presets.import', act(async (_m, s) => {
      const path = await deps.dialogs.chooseImport();
      if (path === undefined) return null;
      const text = await readPresetFile(path);
      const r = await s.importPreset({ text });
      const asked = declaredId(text);
      return asked !== undefined && asked !== r.id ? `Imported as ${r.id}: a preset named ${asked} already exists.` : `Imported ${r.id}.`;
    }))
    .on('preset.export', act(async (m, s) => {
      const { text, filename } = await s.exportPreset({ id: m.id, scope: m.scope });
      const path = await deps.dialogs.chooseExport(filename);
      if (path === undefined) return null;
      // The Linux Save dialog adds no extension; its overwrite check then saw another name, so never overwrite.
      const named = extname(path) === '.sagepreset';
      const target = named ? path : `${path}.sagepreset`;
      await writeFile(target, text, { encoding: 'utf8', flag: named ? 'w' : 'wx' });
      return `Exported ${m.id} to ${target}.`;
    }, false));
}

/** The realpath of path, when it is a regular <id>.sagepreset (no link) inside the library folder; else a refusal. */
async function insideLibrary(path: string, id: string, libraryDir: string): Promise<string> {
  const [real, dir] = await Promise.all([realpath(path), realpath(libraryDir)]);
  const rel = relative(dir, real);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) throw new LibraryError(`${path} is not in the preset library.`);
  if (!(await lstat(path)).isFile() || basename(real) !== `${id}.sagepreset`) throw new LibraryError(`${path} is not a library preset file.`);
  return real;
}

/** Import reads in aligned chunks of this many bytes. */
const READ_CHUNK = 4096;

/** The text of a regular .sagepreset file of at most MAX_PRESET_TEXT bytes, read through one handle. */
async function readPresetFile(path: string): Promise<string> {
  if (extname(path) !== '.sagepreset') throw new LibraryError(`${path} is not a .sagepreset file.`);
  const tooBig = new LibraryError(`${path} is larger than 64 KB.`);
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK); // a FIFO must not block the open
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new LibraryError(`${path} is not a file.`);
    if (info.size > MAX_PRESET_TEXT) throw tooBig;
    // The size may lie (a /proc file says 0) or grow: read whole chunks only until past the cap.
    const buffer = Buffer.alloc(MAX_PRESET_TEXT + READ_CHUNK);
    let length = 0;
    while (length <= MAX_PRESET_TEXT) {
      const { bytesRead } = await handle.read(buffer, length, READ_CHUNK, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length > MAX_PRESET_TEXT) throw tooBig;
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, length));
    } catch {
      throw new LibraryError(`${path} is not UTF-8 text.`);
    }
  } finally {
    await handle.close();
  }
}

/** Whether a built-in preset has id. */
async function isBuiltinId(s: PresetService, id: string): Promise<boolean> {
  return (await s.listPresets()).presets.some((p) => p.scope === 'builtin' && p.id === id);
}

/** The id the preset text declares, if it parses. */
function declaredId(text: string): string | undefined {
  try {
    const id: unknown = (JSON.parse(text) as { id?: unknown } | null)?.id;
    return typeof id === 'string' ? id : undefined;
  } catch {
    return undefined; // the sidecar accepted it, so only the rename message is lost
  }
}
