// The preset editor (Direct Building B8.2): Duplicate & Edit opens a draft of a copy of any preset
// (app-core's PresetDraft), validates it through presets.expand after each change settles, previews
// it through the anim.preview path, and saves it to the talk (one setPreset edit) or to My library.
import { describeEditError } from '@sage/app-core/fonts';
import { openDraft, toDoc, type PresetDraft } from '@sage/app-core/preset-editor';
import { presetService, type Preset } from '@sage/app-core/preset-protocol';
import { SidecarError } from '@sage/app-core/sidecar-client';
import type { EditOp } from '@sage/app-core/edit-protocol';
import type { PresetEditorView } from '../../shared/state/animations.ts';
import type { App } from '../app.ts';
import type { PreviewRequest } from './animations-controller.ts';

/** Typing in a field validates once it pauses this long, not on every keystroke. */
export const VALIDATE_DEBOUNCE_MS = 300;

export function installPresetEditor(app: App, preview: (m: PreviewRequest) => void): void {
  let draft: PresetDraft | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Bumped by every open, close and replace, so an open still in flight cannot reinstate its draft. */
  let generation = 0;
  const view = (): PresetEditorView | null => app.store.state.animations.editor;
  /** Writes to the sheet only while the draft `key` is still the one open. */
  const patch = (key: number, changes: Partial<PresetEditorView>): void => {
    const v = view();
    if (v && draft && v.key === key && draft.key === key) app.store.patch('animations', { editor: { ...v, ...changes } });
  };
  const service = () => {
    const client = app.sidecar.current?.client;
    if (!client) throw new Error('The sidecar is not running.');
    return presetService(client);
  };
  /** Saves the draft once it validates; the outcome shows in its sheet, and a saved preset joins the
   *  catalog. It revalidates first: the sheet's problems lag an edit by the debounce. */
  const save = async (key: number, task: (d: PresetDraft) => Promise<string>): Promise<void> => {
    const d = draft;
    if (!d || d.key !== key) return;
    const problems = await expandProblems(d);
    if (problems.length > 0) return patch(key, { problems });
    if (draft?.key !== key) return; // closed or reopened while it validated
    try {
      patch(key, { status: await task(d) });
      await app.commands.dispatch({ type: 'animations.reload' });
    } catch (e) { patch(key, { status: describeEditError(e) }); }
  };
  const validate = (): void => {
    clearTimeout(timer);
    const d = draft;
    if (!d) return;
    timer = setTimeout(() => void expandProblems(d).then((problems) => { if (draft === d) patch(d.key, { problems }); }), VALIDATE_DEBOUNCE_MS);
  };
  const expandProblems = async (d: PresetDraft): Promise<readonly string[]> => {
    try { return (await service().expandPreset({ doc: toDoc(d) })).problems; } catch (e) { return rpcProblems(e) ?? [describeEditError(e)]; }
  };
  const replace = (d: PresetDraft | undefined): void => {
    clearTimeout(timer);
    generation += 1;
    draft = d;
    app.store.patch('animations', { editor: d ? { key: d.key, doc: toDoc(d), problems: [], status: null } : null });
    validate();
  };
  app.commands
    .on('preset.editor.open', async (m) => {
      const gen = ++generation;
      try {
        const { doc } = await service().getPreset({ id: m.id, scope: m.scope });
        if (gen === generation) replace(openDraft(duplicate(doc, new Set(app.store.state.animations.catalog.map((c) => c.id)))));
      } catch (e) {
        if (gen === generation) app.store.patch('animations', { status: `${m.id} cannot be edited: ${describeEditError(e)}` });
      }
    })
    .on('preset.editor.update', (m) => {
      if (!draft || draft.key !== m.key) return;
      // The doc stays as the sheet sent it: presets.expand reports what is wrong with it.
      draft = { key: draft.key, doc: structuredClone(m.doc) as Preset };
      patch(draft.key, { doc: toDoc(draft) });
      validate();
    })
    .on('preset.editor.validate', validate)
    .on('preset.editor.preview', (m) => {
      const d = draft;
      if (!d) return;
      preview({ target: m.target, preset: d.doc.id, doc: toDoc(d), loop: m.loop, onRefuse: (status) => patch(d.key, { status }) });
    })
    .on('preset.editor.saveToTalk', (m) => save(m.key, async (d) => saveToTalk(app, madeByApp(d))))
    .on('preset.editor.saveToLibrary', (m) => save(m.key, async (d) => {
      const saved = await service().savePreset({ doc: madeByApp(d), replace: m.replace ?? false });
      return `Saved ${saved.doc.name} to My library.`;
    }))
    .on('preset.editor.close', () => replace(undefined));
  app.talk.addHooks({ closed: () => replace(undefined) });
}

/** The copy Duplicate & Edit opens: a fresh id no catalog preset has, so a save never shadows its source. */
function duplicate(doc: Preset, taken: ReadonlySet<string>): Preset {
  const base = `${doc.id}-copy`;
  let id = base;
  for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
  return { ...doc, id, name: `${doc.name} copy` };
}

/** The person edited it, so both save paths write it as made by the app. */
const madeByApp = (d: PresetDraft): Preset => ({ ...toDoc(d), made: 'app' });

/** A structurally invalid draft: presets.expand refuses it, listing every problem in the error's data. */
function rpcProblems(e: unknown): readonly string[] | undefined {
  const data = e instanceof SidecarError ? e.rpcError?.data : undefined;
  const problems: unknown = typeof data === 'object' && data !== null ? (data as { problems?: unknown }).problems : undefined;
  return Array.isArray(problems) && problems.every((p) => typeof p === 'string') ? problems : undefined;
}

/** One setPreset edit (one undo step) writing the draft into talk.json's presets. */
async function saveToTalk(app: App, doc: Preset): Promise<string> {
  if (!app.editing.editable || app.editing.spineStale) throw new Error('The talk cannot be changed right now.');
  const op: EditOp = { op: 'setPreset', args: { id: doc.id, preset: doc } };
  const r = await app.editing.apply(op);
  // A refused edit leaves its reason in the store's error (editing-controller's perform).
  if (!r?.ok) throw new Error(`${doc.name} was not saved to this talk: ${(!r && app.store.state.error) || 'the edit was refused'}`);
  return `Saved ${doc.name} to this talk.`;
}
