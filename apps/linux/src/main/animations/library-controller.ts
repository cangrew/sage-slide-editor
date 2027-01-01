// The personal preset library (Direct Building B6.9): save to and copy from the library, delete,
// import and export. The main process owns every file: import reads the picked file and sends its
// text, export writes the text presets.export returns, and delete trashes only a path inside the library.
import { realpath, stat, readFile, writeFile } from 'node:fs/promises';
import { extname, isAbsolute, relative } from 'node:path';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { describeEditError } from '@sage/app-core/fonts';
import { MAX_PRESET_TEXT, presetService, type PresetService } from '@sage/app-core/preset-protocol';
import type { App } from '../app.ts';
import { talkCopy } from './animations-controller.ts';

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
      say(done);
      if (reloads) await deps.reload();
    } catch (e) {
      say(describeEditError(e));
    }
  };
  app.commands
    .on('preset.saveToLibrary', act(async (m, s) => {
      const { doc } = await s.getPreset({ id: m.id, scope: m.scope });
      const r = await s.savePreset({ doc, replace: m.replace ?? false });
      return `Saved ${r.id} to the library.`;
    }))
    .on('preset.copyToTalk', act(async (m) => {
      if (!app.editing.editable) throw new LibraryError('Presets cannot be copied into the talk right now.');
      const copy = await talkCopy(app, m.id, m.scope);
      if (!copy.write) return `The talk already has ${m.id} as ${copy.id}.`;
      const op = { op: 'batch', args: { title: 'Copy Preset to Talk', ops: [{ op: 'setPreset', args: copy.write }] } } as EditOp;
      return (await app.editing.apply(op)) ? `Copied ${m.id} into the talk as ${copy.id}.` : null;
    }))
    .on('preset.delete', act(async (m, s) => {
      if (m.scope !== 'library') throw new LibraryError('Only library presets can be deleted.');
      const entry = (await s.listPresets()).presets.find((p) => p.scope === 'library' && p.id === m.id);
      if (!entry?.path) throw new LibraryError(`There is no library preset ${m.id}.`);
      await deps.trash(await insideLibrary(entry.path, deps.libraryDir()));
      return `Moved ${m.id} to the Trash.`;
    }))
    .on('presets.import', act(async (_m, s) => {
      const path = await deps.dialogs.chooseImport();
      if (path === undefined) return null;
      const text = await readPresetFile(path);
      const r = await s.importPreset({ text });
      const asked = declaredId(text);
      return asked !== undefined && asked !== r.id ? `Imported as ${r.id}: the library already has ${asked}.` : `Imported ${r.id}.`;
    }))
    .on('preset.export', act(async (m, s) => {
      const { text, filename } = await s.exportPreset({ id: m.id, scope: m.scope });
      const path = await deps.dialogs.chooseExport(filename);
      if (path === undefined) return null;
      await writeFile(path, text, 'utf8');
      return `Exported ${m.id} to ${path}.`;
    }, false));
}

/** The realpath of path, when it lies inside the library folder; else a refusal. */
async function insideLibrary(path: string, libraryDir: string): Promise<string> {
  const [real, dir] = await Promise.all([realpath(path), realpath(libraryDir)]);
  const rel = relative(dir, real);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) throw new LibraryError(`${path} is not in the preset library.`);
  return real;
}

/** The text of a regular .sagepreset file of at most MAX_PRESET_TEXT bytes. */
async function readPresetFile(path: string): Promise<string> {
  if (extname(path) !== '.sagepreset') throw new LibraryError(`${path} is not a .sagepreset file.`);
  const tooBig = new LibraryError(`${path} is larger than 64 KB.`);
  const info = await stat(path);
  if (!info.isFile()) throw new LibraryError(`${path} is not a file.`);
  if (info.size > MAX_PRESET_TEXT) throw tooBig;
  const bytes = await readFile(path);
  if (bytes.length > MAX_PRESET_TEXT) throw tooBig; // it grew after the stat
  return bytes.toString('utf8');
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
