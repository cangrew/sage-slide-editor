// The font picker (FontPicker.swift over app-core's FontPickerModel) for a theme editor role or
// for the format bar's Font button (ElementFontSheet in TalkWindowModel+Themes.swift): a pick
// for an element is embedded into the talk (fonts.add, undoable) and then set on the object
// (setStyle fontFamily, undoable).
import { FontEmbedder, FontPickerModel, describeEditError, fontWeightsFor, type OtherEditRunner } from '@sage/app-core/fonts';
import type { FontInfo, ThemeService } from '@sage/app-core/theme-protocol';
import type { FontPickerOwner, FontPickerView } from '../../shared/state/themes.ts';
import type { EditorController } from './editor-controller.ts';
import type { ThemesController } from './themes-controller.ts';

export interface FontHost {
  themes: ThemesController;
  editor: EditorController;
  service: () => ThemeService | undefined;
  edits: OtherEditRunner;
  /** The id of the object the format bar acts on, if any. */
  formatTarget: () => string | undefined;
  /** Sets an element's font-family (undoable); undefined when it worked, else why not. */
  setFontFamily: (id: string, fontFamily: string) => Promise<string | undefined>;
}

const NO_TALK = 'Open a talk to add fonts.';

export class FontController {
  private model: FontPickerModel | undefined;
  private stop: (() => void) | undefined;
  private view: FontPickerView | null = null;

  constructor(private readonly host: FontHost) {}

  get state(): FontPickerView | null { return this.view; }

  open(owner: FontPickerOwner): void {
    this.close();
    const selectedId = owner === 'element' ? null : this.host.editor.currentDraft?.font(owner).id ?? null;
    const target = owner === 'element' ? this.host.formatTarget() ?? null : null;
    if (owner === 'element' && !target) throw new Error('Select a text object on the canvas first.');
    if (owner !== 'element' && !this.host.editor.isOpen) throw new Error('No theme is being edited.');
    const model = new FontPickerModel(this.host.service);
    this.model = model;
    this.view = {
      owner, query: '', category: null, results: [], searching: false, error: null,
      selectedId, target, busy: false, pickError: null, embedded: [],
    };
    this.stop = model.subscribe(() => this.mirror());
    this.publish();
    model.start();
    if (owner === 'element') void this.listEmbedded();
  }

  close(): void {
    this.stop?.();
    this.model?.dispose();
    this.stop = undefined;
    this.model = undefined;
    this.view = null;
    this.publish();
  }

  /** Closes the picker if a theme editor role has it (the editor sheet is going away). */
  closeEditorPicker(): void {
    if (this.view && this.view.owner !== 'element') this.close();
  }

  showError(text: string): void { this.set({ busy: false, pickError: text }); }

  setQuery(query: string): void { this.model?.setQuery(query); }
  setCategory(category: string | null): void { this.model?.setCategory(category ?? undefined); }

  /** A family from the results (or, for an element, one the talk embeds already). */
  async pick(id: string): Promise<void> {
    const v = this.view;
    if (!v) return;
    const info = v.results.find((f) => f.id === id) ?? this.embeddedInfo(id);
    if (!info) throw new Error('That font is no longer in the list.');
    if (v.owner !== 'element') {
      this.host.editor.setGoogleFont(v.owner, info);
      this.close();
      return;
    }
    const session = this.model;
    this.set({ busy: true, pickError: null });
    const err = await this.embedAndApplyFont(info, v.target ?? undefined);
    if (this.model !== session) return; // closed (or reopened) meanwhile
    if (err) this.set({ busy: false, pickError: err });
    else this.close();
  }

  /** fonts.list: the fonts the open talk embeds (the element picker lists them first). */
  async listEmbedded(): Promise<void> {
    const s = this.host.service();
    if (!s) { this.set({ pickError: NO_TALK }); return; }
    try {
      const fonts = await new FontEmbedder(s).embedded();
      this.set({ embedded: fonts });
    } catch (e) {
      this.set({ pickError: describeEditError(e) });
    }
  }

  /**
   * Embeds a Google font into the talk (undoable), then sets it on `target` (the object is named
   * before embedding: adding the font rewrites theme.css and the canvas reloads, so the style
   * goes to the source directly). Returns an error message, or undefined.
   */
  async embedAndApplyFont(info: FontInfo, target = this.host.formatTarget()): Promise<string | undefined> {
    const s = this.host.service();
    if (!s) return NO_TALK;
    try {
      const r = await new FontEmbedder(s, this.host.edits).embed(info.id, { family: info.family, weights: fontWeightsFor('body', info) });
      if (!target) return undefined;
      return await this.host.setFontFamily(target, r.fontFamily);
    } catch (e) {
      return describeEditError(e);
    }
  }

  /** An embedded font as a catalog entry (fonts.add of a family already there adds nothing). */
  private embeddedInfo(id: string): FontInfo | undefined {
    const e = this.view?.embedded.find((f) => f.id === id);
    if (!e) return undefined;
    return {
      id: e.id, family: e.family, category: 'sans-serif', weights: e.weights, styles: e.styles,
      subsets: [e.subset], defSubset: e.subset, variable: false, license: 'OFL-1.1',
    };
  }

  private mirror(): void {
    const m = this.model?.state;
    if (!m || !this.view) return;
    this.set({ query: m.query, category: m.category ?? null, results: m.results, searching: m.searching, error: m.error ?? null });
  }

  private set(part: Partial<FontPickerView>): void {
    if (!this.view) return;
    this.view = { ...this.view, ...part };
    this.publish();
  }

  private publish(): void {
    this.host.themes.patchState({ picker: this.view });
  }
}
