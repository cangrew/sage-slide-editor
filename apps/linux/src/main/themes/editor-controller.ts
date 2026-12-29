// The theme editor sheet (ThemeEditor.swift): a draft of a user theme (app-core's
// ThemeEditorDraft) the sheet edits role by role, saved through theme.save (fonts downloaded).
// Built-ins are never edited in place: "Duplicate and Edit" edits a copy.
import { STANDARD_TYPE_SCALE, type FontInfo, type TypeScale } from '@sage/app-core/theme-protocol';
import { ThemeEditorDraft, type ColorRole, type ThemeSide } from '@sage/app-core/themes-model';
import type { FontRoleName } from '@sage/app-core/fonts';
import type { ThemeEntry } from '@sage/app-core/theme-library';
import { FONT_PRESETS, HEADING_WEIGHTS, TRACKING_MAX, TYPE_SIZE_MAX, TYPE_SIZE_MIN } from '../../shared/state/themes.ts';
import type { ThemesController } from './themes-controller.ts';
import { editorViewOf } from './views.ts';

type SizeKey = 'xl' | 'l' | 'm' | 's' | 'sub' | 'cap' | 'eyebrow';
const SIZE_KEYS: readonly SizeKey[] = ['xl', 'l', 'm', 's', 'sub', 'cap', 'eyebrow'];
const TRACKING_STEP = 10;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The type scale with `patch` merged in and held to the editor's ranges. */
export function clampedType(type: TypeScale, patch: Partial<TypeScale>): TypeScale {
  const next = { ...type, ...patch };
  const sizes = Object.fromEntries(SIZE_KEYS.map((k) => [k, clamp(next[k], TYPE_SIZE_MIN, TYPE_SIZE_MAX)])) as Record<SizeKey, number>;
  const weight = HEADING_WEIGHTS.reduce((best, w) => (Math.abs(w - next.headingWeight) < Math.abs(best - next.headingWeight) ? w : best));
  const tracking = Math.round(clamp(next.headingTracking, 0, TRACKING_MAX) * TRACKING_STEP) / TRACKING_STEP;
  return { ...sizes, headingWeight: weight, headingTracking: tracking };
}

/** A draft with a new name and description (an empty description is left out). */
export function renamed(draft: ThemeEditorDraft, name: string | undefined, description: string | undefined): ThemeEditorDraft {
  const d = name === undefined ? draft : draft.update({ name });
  if (description === undefined) return d;
  const { description: _old, ...rest } = d.theme;
  return new ThemeEditorDraft(description === '' ? rest : { ...rest, description });
}

export class EditorController {
  private draft: ThemeEditorDraft | undefined;
  private entry: ThemeEntry | undefined;
  private saving = false;

  constructor(private readonly themes: ThemesController) {}

  get isOpen(): boolean { return this.draft !== undefined; }
  get currentDraft(): ThemeEditorDraft | undefined { return this.draft; }

  /** Edit (a user theme) or Duplicate and Edit (a built-in). */
  open(id: string): void {
    const e = this.themes.entry(id);
    const target = e.builtin ? this.themes.duplicate(id) : e;
    if (!target) return; // the duplicate failed: its error is in the footer
    this.entry = target;
    this.draft = new ThemeEditorDraft(target.theme);
    this.saving = false;
    this.publish();
  }

  close(): void {
    this.draft = undefined;
    this.entry = undefined;
    this.saving = false;
    this.publish();
  }

  setText(name: string | undefined, description: string | undefined): void {
    this.change((d) => renamed(d, name, description));
  }

  setColor(role: ColorRole, side: ThemeSide, css: string): void {
    this.change((d) => d.setColor(role, side, css));
  }

  setPreset(role: FontRoleName, index: number): void {
    const p = FONT_PRESETS[role][index];
    if (!p) throw new Error('That font preset does not exist.');
    this.change((d) => d.setFont(role, p));
  }

  setGoogleFont(role: FontRoleName, font: FontInfo): void {
    this.change((d) => d.setGoogleFont(role, font));
  }

  setType(patch: Partial<TypeScale>): void {
    this.change((d) => d.setType(clampedType(d.type, patch)));
  }

  resetType(): void {
    this.change((d) => d.setType(STANDARD_TYPE_SCALE));
  }

  /** Saves the draft over its theme; the sheet closes when it worked. */
  async save(): Promise<ThemeEntry | undefined> {
    const d = this.draft, e = this.entry;
    if (!d || !e || this.saving) return undefined;
    if (d.theme.name.trim() === '') throw new Error('Give the theme a name first.');
    if (!this.themes.canUseTalk) throw new Error('Open a talk to save themes.');
    this.saving = true;
    this.publish();
    const saved = await this.themes.model.save(new ThemeEditorDraft({ ...d.theme, name: d.theme.name.trim() }), e);
    this.saving = false;
    if (saved && this.entry === e) this.close();
    else this.publish();
    return saved;
  }

  private change(fn: (d: ThemeEditorDraft) => ThemeEditorDraft): void {
    if (!this.draft) throw new Error('No theme is being edited.');
    this.draft = fn(this.draft);
    this.publish();
  }

  publish(): void {
    const d = this.draft, e = this.entry;
    const view = d && e ? editorViewOf(e.id, d, this.saving, this.themes.facesOf({ ...e, theme: d.theme })) : null;
    this.themes.patchState({ editor: view });
  }
}
