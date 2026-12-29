// The theme library, theme editor and font picker (Phase 7).
// This feature's slice of AppState (AppState['themes']). Plain data only.
import type { EmbeddedFont, FontInfo, FontRole, TypeScale } from '@sage/app-core/theme-protocol';
import type { ColorRole, ThemeSide } from '@sage/app-core/themes-model';
import type { FontRoleName } from '@sage/app-core/fonts';

export type { ColorRole, EmbeddedFont, FontInfo, FontRole, FontRoleName, ThemeSide, TypeScale };

/** One half of a card: the colours the swatch paints (unreadable CSS shows as grey). */
export interface SwatchColors {
  bg: string;
  ink: string;
  ink2: string;
  ink3: string;
  accents: readonly [string, string, string];
}

export interface SwatchView {
  light: SwatchColors;
  dark: SwatchColors;
  /** CSS font-family lists for the "Aa" (display) and the side's label (body). */
  display: string;
  body: string;
}

/** A woff2 the renderer loads with the FontFace API (a sage-film:// URL of the theme folder). */
export interface FontFaceView {
  family: string;
  url: string;
  weight: string;
  style: 'normal' | 'italic';
}

export interface ThemeCardView {
  id: string;
  name: string;
  description: string | null;
  builtin: boolean;
  /** "Fraunces · Source Sans 3 · JetBrains Mono" */
  fontsLine: string;
  fonts: Readonly<Record<FontRoleName, FontRole>>;
  swatch: SwatchView;
  faces: readonly FontFaceView[];
}

export interface ThemeEditorView {
  /** The user theme being edited (its id never changes). */
  entryId: string;
  name: string;
  description: string;
  colors: Readonly<Record<ThemeSide, Readonly<Record<ColorRole, string>>>>;
  fonts: Readonly<Record<FontRoleName, FontRole>>;
  type: TypeScale;
  swatch: SwatchView;
  warnings: readonly string[];
  saving: boolean;
  faces: readonly FontFaceView[];
}

/** Who the font picker is open for: a theme editor role, or the selected canvas element. */
export type FontPickerOwner = FontRoleName | 'element';

export interface FontPickerView {
  owner: FontPickerOwner;
  query: string;
  category: string | null;
  results: readonly FontInfo[];
  searching: boolean;
  error: string | null;
  /** The family the role uses now (checked in the list). */
  selectedId: string | null;
  /** Element picker: the object the font goes to. */
  target: string | null;
  /** Element picker: embedding and setting the font. */
  busy: boolean;
  /** Element picker: why the last pick failed. */
  pickError: string | null;
  /** Element picker: the fonts the talk embeds already. */
  embedded: readonly EmbeddedFont[];
}

export interface ThemesState {
  entries: readonly ThemeCardView[];
  selectedId: string | null;
  /** The theme applied last in this session (its card has a checkmark). */
  appliedId: string | null;
  busy: boolean;
  status: string | null;
  error: string | null;
  /** A beat-format talk is open, so themes can be applied, saved and fonts searched. */
  canUseTalk: boolean;
  editor: ThemeEditorView | null;
  picker: FontPickerView | null;
}

export const initialThemes: ThemesState = {
  entries: [], selectedId: null, appliedId: null, busy: false, status: null, error: null,
  canUseTalk: false, editor: null, picker: null,
};

/** Font faces that need no download on Linux: talk.css's Manrope and the system's generic faces. */
export const FONT_PRESETS: Readonly<Record<FontRoleName, readonly FontRole[]>> = {
  display: [
    { family: 'Manrope', fallback: 'system-ui, "Cantarell", "Noto Sans", sans-serif', source: 'engine' },
    { family: 'system-ui', fallback: '"Cantarell", "Noto Sans", sans-serif', source: 'system' },
  ],
  body: [
    { family: 'system-ui', fallback: '"Cantarell", "Noto Sans", "Segoe UI", Roboto, sans-serif', source: 'system' },
    { family: 'Manrope', fallback: 'system-ui, sans-serif', source: 'engine' },
  ],
  mono: [
    { family: 'DejaVu Sans Mono', fallback: 'ui-monospace, "Liberation Mono", monospace', source: 'system' },
    { family: 'monospace', fallback: 'ui-monospace, "DejaVu Sans Mono", monospace', source: 'system' },
  ],
};

/** The picker's category filter (app-core's FONT_CATEGORIES, kept here so the renderer needs no model code). */
export const FONT_CATEGORY_LIST = ['sans-serif', 'serif', 'display', 'handwriting', 'monospace'] as const;
export type FontCategory = (typeof FONT_CATEGORY_LIST)[number];

export const TYPE_SIZE_MIN = 8;
export const TYPE_SIZE_MAX = 400;
export const HEADING_WEIGHTS: readonly number[] = [400, 500, 600, 700, 800, 900];
export const TRACKING_MAX = 1.5;
