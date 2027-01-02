// The preset editor (Direct Building B8.2): Duplicate & Edit opens a draft of a copy of any preset
// (app-core's PresetDraft), validates it through presets.expand after each change settles, previews
// it through the anim.preview path, and saves it to the talk (one setPreset edit) or to My library.
import { describeEditError } from '@sage/app-core/fonts';
import { openDraft, toDoc, type PresetDraft } from '@sage/app-core/preset-editor';
import { presetService, type Preset } from '@sage/app-core/preset-protocol';
import type { EditOp } from '@sage/app-core/edit-protocol';
import type { PresetEditorView } from '../../shared/state/animations.ts';
import type { App } from '../app.ts';
import type { PreviewRequest } from './animations-controller.ts';

/** Typing in a field validates once it pauses this long, not on every keystroke. */
export const VALIDATE_DEBOUNCE_MS = 300;

export function installPresetEditor(app: App, preview: (m: PreviewRequest) => void): void {
  let draft: PresetDraft | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const view = (): PresetEditorView | null => app.store.state.animations.editor;
  const patch = (changes: Partial<PresetEditorView>): void => {
    const v = view();
    if (v && draft && v.key === draft.key) app.store.patch('animations', { editor: { ...v, ...changes } });
  };
  const service = () => {
    const client = app.sidecar.current?.client;
    if (!client) throw new Error('The sidecar is not running.');
    return presetService(client);
  };
  /** Saves the draft; the outcome shows in the sheet, and a saved preset joins the catalog. */
  const save = async (task: (d: PresetDraft) => Promise<string>): Promise<void> => {
    if (!draft) return;
    try {
      patch({ status: await task(draft) });
      await app.commands.dispatch({ type: 'animations.reload' });
    } catch (e) { patch({ status: describeEditError(e) }); }
  };
  const validate = (): void => {
    clearTimeout(timer);
    const d = draft;
    if (!d) return;
    timer = setTimeout(() => void expandProblems(d).then((problems) => { if (draft === d) patch({ problems }); }), VALIDATE_DEBOUNCE_MS);
  };
  const expandProblems = async (d: PresetDraft): Promise<readonly string[]> => {
    try { return (await service().expandPreset({ doc: toDoc(d) })).problems; } catch (e) { return [describeEditError(e)]; }
  };
  const replace = (d: PresetDraft | undefined): void => {
    clearTimeout(timer);
    draft = d;
    app.store.patch('animations', { editor: d ? { key: d.key, doc: toDoc(d), problems: [], status: null } : null });
    validate();
  };
  app.commands
    .on('preset.editor.open', async (m) => {
      try {
        replace(openDraft((await service().getPreset({ id: m.id, scope: m.scope })).doc));
      } catch (e) {
        app.store.patch('animations', { status: `${m.id} cannot be edited: ${describeEditError(e)}` });
      }
    })
    .on('preset.editor.update', (m) => {
      if (!draft) return;
      draft = { key: draft.key, doc: structuredClone(m.doc) };
      patch({ doc: toDoc(draft) });
      validate();
    })
    .on('preset.editor.validate', validate)
    .on('preset.editor.preview', (m) => {
      if (draft) preview({ target: m.target, preset: draft.doc.id, doc: toDoc(draft), loop: m.loop });
    })
    .on('preset.editor.saveToTalk', () => save(async (d) => saveToTalk(app, toDoc(d))))
    .on('preset.editor.saveToLibrary', (m) => save(async (d) => {
      const saved = await service().savePreset({ doc: toDoc(d), replace: m.replace ?? false });
      return `Saved ${saved.doc.name} to My library.`;
    }))
    .on('preset.editor.close', () => replace(undefined));
  app.talk.addHooks({ closed: () => replace(undefined) });
}

/** One setPreset edit (one undo step) writing the draft, made by the app, into talk.json's presets. */
async function saveToTalk(app: App, doc: Preset): Promise<string> {
  if (!app.editing.editable || app.editing.spineStale) throw new Error('The talk cannot be changed right now.');
  const op: EditOp = { op: 'setPreset', args: { id: doc.id, preset: { ...doc, made: 'app' } } };
  const r = await app.editing.apply(op);
  if (!r?.ok) throw new Error(`${doc.name} was not saved to this talk.`);
  return `Saved ${doc.name} to this talk.`;
}
