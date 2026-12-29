// The Themes window's library side (ThemesView.swift's actions over app-core's ThemesModel):
// apply (undoable through the talk's edit session), save the talk's look, import, duplicate,
// export, reveal, delete, validate. The model's state is mirrored into AppState.themes.
import { existsSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import type { OtherEditRunner } from '@sage/app-core/fonts';
import { describeEditError } from '@sage/app-core/fonts';
import type { ThemeEntry, ThemeLibrary } from '@sage/app-core/theme-library';
import type { ApplyResult, ThemeService, ValidateResult } from '@sage/app-core/theme-protocol';
import { ThemesModel } from '@sage/app-core/themes-model';
import type { AppState } from '../../shared/state.ts';
import type { FontFaceView, ThemeCardView, ThemesState } from '../../shared/state/themes.ts';
import type { Store } from '../state/store.ts';
import type { FilmRoots } from '../films/film-roots.ts';
import { cardOf, fontFacesOf, type FaceSources } from './views.ts';

/** File dialogs and desktop actions, injected so tests run without Electron. */
export interface ThemeDialogs {
  chooseImports(): Promise<string[]>;
  chooseExport(name: string): Promise<string | undefined>;
  confirmDelete(name: string): Promise<boolean>;
  reveal(path: string): void;
}

export interface ThemesHost {
  store: Store<AppState>;
  /** The open talk's sidecar, when it can take theme and font calls. */
  service: () => ThemeService | undefined;
  edits: OtherEditRunner;
  roots: FilmRoots;
  dialogs: ThemeDialogs;
  /** talk.css's Manrope, if found. */
  manrope: string | undefined;
}

const DEFAULT_THEME_NAME = 'My Theme';
const THEME_EXTENSION = '.talktheme';

export class ThemesController {
  private current!: ThemesModel;
  private stop: (() => void) | undefined;
  private readonly cards = new WeakMap<ThemeEntry, ThemeCardView>();
  private localError: string | null = null;
  private localStatus: string | null = null;

  constructor(private readonly host: ThemesHost, library: ThemeLibrary) {
    this.useLibrary(library);
    let can = this.canUseTalk;
    host.store.subscribe(() => {
      if (this.canUseTalk !== can) { can = this.canUseTalk; this.publish(); }
    });
  }

  get model(): ThemesModel { return this.current; }
  get library(): ThemeLibrary { return this.current.library; }
  get canUseTalk(): boolean { return this.host.service() !== undefined; }

  /** Swaps the library (the self-test uses a temp one, never the user's). */
  useLibrary(library: ThemeLibrary): void {
    this.stop?.();
    this.current = new ThemesModel(library, { service: this.host.service, edits: this.host.edits });
    this.stop = this.current.subscribe(() => this.publish());
    this.publish();
  }

  entry(id: string): ThemeEntry {
    const e = this.current.state.entries.find((x) => x.id === id);
    if (!e) throw new Error('That theme is no longer in the library.');
    return e;
  }

  // --- faces and state -----------------------------------------------------------------

  /** The sources the renderer loads woff2 files from (theme folders registered as film roots). */
  get faceSources(): FaceSources {
    const roots = this.host.roots;
    const m = this.host.manrope;
    return {
      exists: existsSync,
      url: (dir, file) => { try { return roots.url(roots.add(dir), file); } catch { return undefined; } },
      manrope: m ? [dirname(m), basename(m)] : undefined,
    };
  }

  facesOf(entry: ThemeEntry): FontFaceView[] {
    return fontFacesOf(entry.theme, entry.path, this.faceSources);
  }

  private card(e: ThemeEntry): ThemeCardView {
    const cached = this.cards.get(e);
    if (cached) return cached;
    const c = cardOf(e, this.facesOf(e));
    this.cards.set(e, c);
    return c;
  }

  publish(): void {
    const m = this.current.state;
    this.host.store.update((s) => ({
      ...s,
      themes: {
        ...s.themes,
        entries: m.entries.map((e) => this.card(e)),
        selectedId: m.selectedID ?? null,
        appliedId: m.appliedID ?? null,
        busy: m.busy,
        status: this.localStatus ?? m.status ?? null,
        error: this.localError ?? m.error ?? null,
        canUseTalk: this.canUseTalk,
      },
    }));
  }

  /** Other parts of the feature (editor, font picker) publish their own members. */
  patchState(part: Partial<ThemesState>): void {
    this.host.store.patch('themes', part);
  }

  /** A new action starts: messages of the last one go. */
  private begin(): void {
    this.localError = null;
    this.localStatus = null;
  }

  /** A failure outside the model's own actions, in the Themes window's footer. */
  showError(text: string): void { this.fail(text); }

  private fail(text: string): void {
    this.localError = text;
    this.publish();
  }

  // --- library actions -----------------------------------------------------------------

  reload(): void { this.current.reload(); }

  select(id: string | null): void { this.current.select(id ?? undefined); }

  async apply(id: string): Promise<ApplyResult | undefined> {
    this.begin();
    return this.current.apply(this.entry(id));
  }

  async saveCurrentTalk(name: string): Promise<ThemeEntry | undefined> {
    this.begin();
    const trimmed = name.trim();
    return this.current.saveCurrentTalk(trimmed === '' ? DEFAULT_THEME_NAME : trimmed);
  }

  duplicate(id: string): ThemeEntry | undefined {
    this.begin();
    return this.current.duplicate(this.entry(id));
  }

  async importDialog(): Promise<void> {
    const paths = await this.host.dialogs.chooseImports();
    for (const p of paths) this.importPath(p);
  }

  importPath(path: string): ThemeEntry | undefined {
    this.begin();
    return this.current.importPackage(path.replace(/\/+$/, ''));
  }

  async exportDialog(id: string): Promise<void> {
    const e = this.entry(id);
    const picked = await this.host.dialogs.chooseExport(e.theme.name);
    if (!picked) return;
    this.begin();
    this.current.export(e, picked.endsWith(THEME_EXTENSION) ? picked : `${picked}${THEME_EXTENSION}`);
  }

  reveal(id: string): void {
    this.host.dialogs.reveal(this.entry(id).path);
  }

  async deleteConfirmed(id: string): Promise<void> {
    const e = this.entry(id);
    if (e.builtin) { this.fail(`“${e.theme.name}” is a built-in theme; duplicate it to change it.`); return; }
    if (!(await this.host.dialogs.confirmDelete(e.theme.name))) return;
    this.begin();
    await this.current.delete(e);
  }

  /** theme.validate on a library package: its problems and missing fonts, in the status line. */
  async validate(id: string): Promise<ValidateResult | undefined> {
    const e = this.entry(id);
    const s = this.host.service();
    this.begin();
    if (!s) { this.fail('Open a talk first (themes are checked by the talk\'s helper process).'); return undefined; }
    try {
      const r = await s.validateTheme({ path: e.path });
      this.localStatus = describeValidation(e.theme.name, r);
      if (!r.ok) this.localError = this.localStatus;
      this.publish();
      return r;
    } catch (err) {
      this.fail(`Checking “${e.theme.name}”: ${describeEditError(err)}`);
      return undefined;
    }
  }
}

/** "“Paper” is a valid theme." / "... 2 font files are missing (saving it downloads them)." / its problems. */
export function describeValidation(name: string, r: ValidateResult): string {
  if (!r.ok) return `“${name}” is not a valid theme: ${r.problems.join('; ')}`;
  const n = r.missingFonts.length;
  if (n === 0) return `“${name}” is a valid theme.`;
  return `“${name}” is a valid theme, but ${n} font file${n === 1 ? ' is' : 's are'} missing (saving it downloads them).`;
}
