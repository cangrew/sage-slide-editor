// The Themes window's model (port of ThemesModel.swift): the library, applying a theme to the
// open talk (undoable), saving the talk's current look, import, duplicate, delete, and saving
// edits through the sidecar (theme.save regenerates theme.css and downloads fonts).

import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { CSSColor } from './css-color.ts';
import { describeEditError, fontFallbackFor, fontWeightsFor, type FontRoleName, type OtherEditRunner } from './fonts.ts';
import { LibraryError, type ThemeEntry, type ThemeLibrary } from './theme-library.ts';
import {
  STANDARD_TYPE_SCALE, type ApplyResult, type DarkPalette, type FontInfo, type FontRole, type Palette, type Theme,
  type ThemeService, type TypeScale,
} from './theme-protocol.ts';

export type ThemeSide = 'light' | 'dark';
export type ColorRole = 'bg' | 'ink' | 'ink2' | 'ink3' | 'line' | 'panel' | 'accent1' | 'accent2' | 'accent3';

const COLOR_ROLES: readonly ColorRole[] = ['bg', 'ink', 'ink2', 'ink3', 'line', 'panel', 'accent1', 'accent2', 'accent3'];
const FONT_ROLES: readonly FontRoleName[] = ['display', 'body', 'mono'];
const SIDES: readonly ThemeSide[] = ['light', 'dark'];
const COLOR_TITLES: Readonly<Record<ColorRole, string>> = {
  bg: 'Background', ink: 'Text', ink2: 'Secondary text', ink3: 'Captions', line: 'Lines', panel: 'Panels',
  accent1: 'Accent', accent2: 'Accent 2', accent3: 'Accent 3',
};
const FONT_TITLES: Readonly<Record<FontRoleName, string>> = { display: 'Headings', body: 'Text', mono: 'Code' };
const TEXT_ROLES: readonly ColorRole[] = ['ink', 'ink2', 'ink3'];
const MIN_CONTRAST = 4.5; // WCAG AA
const DEFAULT_ACCENT = '#000000';
const DEFAULT_HEADING_WEIGHT = 700;

type AccentRole = 'accent1' | 'accent2' | 'accent3';
const isAccent = (r: ColorRole): r is AccentRole => r === 'accent1' || r === 'accent2' || r === 'accent3';

/** A theme being edited: an immutable theme plus accessors the editor binds to. Edits return a new draft. */
export class ThemeEditorDraft {
  static readonly colorRoles = COLOR_ROLES;
  static readonly fontRoles = FONT_ROLES;
  static colorTitle(role: ColorRole): string { return COLOR_TITLES[role]; }
  static fontRoleTitle(role: FontRoleName): string { return FONT_TITLES[role]; }

  constructor(readonly theme: Theme) {}

  /** A draft whose theme has `changes` merged in. */
  update(changes: Partial<Theme>): ThemeEditorDraft {
    return new ThemeEditorDraft({ ...this.theme, ...changes });
  }

  /** The CSS color of a role; a dark accent that is not set reads as the light one. */
  color(role: ColorRole, side: ThemeSide): string {
    const palette = this.theme[side];
    if (!isAccent(role)) return palette[role];
    return palette[role] ?? this.theme.light[role] ?? DEFAULT_ACCENT;
  }

  /** Sets a role's color. A dark accent equal to the light one is left unset (it inherits). */
  setColor(role: ColorRole, side: ThemeSide, css: string): ThemeEditorDraft {
    if (side === 'light') return this.update({ light: { ...this.theme.light, [role]: css } as Palette });
    if (isAccent(role) && css === this.theme.light[role]) {
      const { [role]: _inherited, ...rest } = this.theme.dark;
      return this.update({ dark: rest });
    }
    return this.update({ dark: { ...this.theme.dark, [role]: css } as DarkPalette });
  }

  font(role: FontRoleName): FontRole { return this.theme.fonts[role]; }

  setFont(role: FontRoleName, font: FontRole): ThemeEditorDraft {
    return this.update({ fonts: { ...this.theme.fonts, [role]: font } });
  }

  /** Uses a Google font for a role, embedding the weights the role needs. */
  setGoogleFont(role: FontRoleName, font: FontInfo): ThemeEditorDraft {
    const heading = this.theme.type?.headingWeight ?? DEFAULT_HEADING_WEIGHT;
    return this.setFont(role, {
      family: font.family, fallback: fontFallbackFor(font.category), source: 'google', id: font.id,
      weights: fontWeightsFor(role, font, heading),
    });
  }

  get type(): TypeScale { return this.theme.type ?? STANDARD_TYPE_SCALE; }

  setType(type: TypeScale): ThemeEditorDraft { return this.update({ type }); }

  /** Text against the background below WCAG AA (4.5:1), as warnings for the editor. */
  get contrastWarnings(): string[] {
    const out: string[] = [];
    for (const side of SIDES) {
      const bg = CSSColor.parse(this.color('bg', side));
      if (!bg) continue;
      for (const role of TEXT_ROLES) {
        const fg = CSSColor.parse(this.color(role, side));
        if (!fg) continue;
        const c = CSSColor.contrast(fg, bg);
        if (c < MIN_CONTRAST) {
          out.push(`${side === 'light' ? 'Slides' : 'Dark passage'}: ${COLOR_TITLES[role].toLowerCase()} is ${c.toFixed(1)}:1 against the background (4.5:1 or more reads well).`);
        }
      }
    }
    return out;
  }
}

export class ThemesError extends Error {
  constructor() {
    super("Open a talk first (themes are applied and saved by the talk's helper process).");
    this.name = 'ThemesError';
  }
}

export interface ThemesModelState {
  readonly entries: readonly ThemeEntry[];
  readonly selectedID: string | undefined;
  readonly busy: boolean;
  readonly status: string | undefined;
  readonly error: string | undefined;
  /** The theme applied last in this session (the cards mark it). */
  readonly appliedID: string | undefined;
}

export interface ThemesModelOptions {
  /** The open talk's sidecar (undefined: no beat-format talk open). */
  service?: () => ThemeService | undefined;
  /** The window's undo stack, so applying a theme is undoable. */
  edits?: OtherEditRunner;
}

export class ThemesModel {
  private current: ThemesModelState;
  private readonly listeners = new Set<() => void>();
  private readonly service: () => ThemeService | undefined;
  private readonly edits: OtherEditRunner | undefined;

  constructor(readonly library: ThemeLibrary, options: ThemesModelOptions = {}) {
    this.service = options.service ?? (() => undefined);
    this.edits = options.edits;
    this.current = { entries: [], selectedID: undefined, busy: false, status: undefined, error: undefined, appliedID: undefined };
    this.reload();
  }

  get state(): ThemesModelState { return this.current; }
  get selected(): ThemeEntry | undefined { return this.current.entries.find((e) => e.id === this.current.selectedID); }
  get canUseTalk(): boolean { return this.service() !== undefined; }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private update(patch: Partial<ThemesModelState>): void {
    this.current = { ...this.current, ...patch };
    for (const l of [...this.listeners]) l();
  }

  select(id: string | undefined): void { this.update({ selectedID: id }); }

  reload(): void {
    const entries = this.library.entries();
    const keep = this.current.selectedID !== undefined && entries.some((e) => e.id === this.current.selectedID);
    this.update({ entries, selectedID: keep ? this.current.selectedID : entries[0]?.id });
  }

  private async run<T>(what: string, body: () => Promise<T>): Promise<T | undefined> {
    this.update({ busy: true });
    try {
      const r = await body();
      this.update({ error: undefined });
      return r;
    } catch (e) {
      this.update({ error: `${what}: ${describeEditError(e)}` });
      return undefined;
    } finally {
      this.update({ busy: false });
    }
  }

  private requireService(): ThemeService {
    const s = this.service();
    if (!s) throw new ThemesError();
    return s;
  }

  // Applying

  /** Restyles the open talk with a library theme; Edit > Undo puts the old look back. */
  async apply(entry: ThemeEntry): Promise<ApplyResult | undefined> {
    const name = entry.theme.name;
    const r = await this.run(`Applying “${name}”`, () => {
      const s = this.requireService();
      const work = () => s.applyTheme({ path: entry.path });
      return this.edits ? this.edits.performOther(`Apply Theme “${name}”`, work, (x) => x.edit) : work();
    });
    if (r) {
      this.update({
        appliedID: entry.id,
        status: r.edit.changed.length === 0
          ? `The talk already uses “${name}”.`
          : `Applied “${name}”${r.edit.ok ? '.' : ', but the rebuild failed.'}`,
      });
    }
    return r;
  }

  // Library

  /** Saves the open talk's current look as a new user theme named `name`. */
  async saveCurrentTalk(name: string): Promise<ThemeEntry | undefined> {
    const id = this.library.uniqueID(name);
    const path = this.library.userPath(id);
    const r = await this.run("Saving the talk's theme", async () => {
      mkdirSync(this.library.userDirectory, { recursive: true });
      return this.requireService().extractTheme({ path, id, name });
    });
    if (!r) return undefined;
    this.reload();
    this.update({ selectedID: id, status: `Saved “${name}” to the library.` });
    return this.selected;
  }

  importPackage(path: string): ThemeEntry | undefined {
    try {
      const e = this.library.importPackage(path);
      this.reload();
      this.update({ selectedID: e.id, status: `Imported “${e.theme.name}”.`, error: undefined });
      return e;
    } catch (e) {
      this.update({ error: `Importing ${path.split('/').filter(Boolean).at(-1) ?? path}: ${describeEditError(e)}` });
      return undefined;
    }
  }

  duplicate(entry: ThemeEntry): ThemeEntry | undefined {
    try {
      const e = this.library.duplicate(entry);
      this.reload();
      this.update({ selectedID: e.id, error: undefined });
      return e;
    } catch (e) {
      this.update({ error: `Duplicating: ${describeEditError(e)}` });
      return undefined;
    }
  }

  async delete(entry: ThemeEntry): Promise<void> {
    try {
      await this.library.delete(entry);
      if (this.current.selectedID === entry.id) this.update({ selectedID: undefined });
      this.reload();
      this.update({ status: `Moved “${entry.theme.name}” to the Trash.`, error: undefined });
    } catch (e) {
      this.update({ error: describeEditError(e) });
    }
  }

  /** Copies a theme package to `destination` (File > Export). */
  export(entry: ThemeEntry, destination: string): void {
    try {
      rmSync(destination, { recursive: true, force: true });
      cpSync(entry.path, destination, { recursive: true });
      this.update({ status: `Exported “${entry.theme.name}”.` });
    } catch (e) {
      this.update({ error: `Exporting: ${describeEditError(e)}` });
    }
  }

  /**
   * Saves an edited user theme: theme.json, a regenerated theme.css and its fonts (downloaded
   * as needed). The id stays; a new name is just a new name.
   */
  async save(draft: ThemeEditorDraft, entry: ThemeEntry): Promise<ThemeEntry | undefined> {
    if (entry.builtin) {
      this.update({ error: new LibraryError('builtin', entry.theme.name).message });
      return undefined;
    }
    const theme: Theme = { ...draft.theme, id: entry.id };
    const r = await this.run(`Saving “${theme.name}”`, () => this.requireService().saveTheme({ path: entry.path, theme }));
    if (!r) return undefined;
    this.reload();
    this.update({ selectedID: entry.id, status: `Saved “${theme.name}”.` });
    return this.selected;
  }
}
