// What the Themes window draws, computed from the library (pure: unit-tested). The card's
// swatches (ThemeSwatch in ThemesView.swift), its font line, and the woff2 faces it loads.
import { join } from 'node:path';
import { CSSColor } from '@sage/app-core/css-color';
import { ThemeEditorDraft, type ColorRole, type ThemeSide } from '@sage/app-core/themes-model';
import type { ThemeEntry } from '@sage/app-core/theme-library';
import type { FontRole, Theme } from '@sage/app-core/theme-protocol';
import type { FontRoleName } from '@sage/app-core/fonts';
import type { FontFaceView, SwatchColors, SwatchView, ThemeCardView, ThemeEditorView } from '../../shared/state/themes.ts';

const UNREADABLE = '#808080';
const ROLES: readonly FontRoleName[] = ['display', 'body', 'mono'];
const ENGINE_WEIGHTS = '400 700';

/** A CSS colour as the swatch paints it: grey when it cannot be read (Color(css:) in Swift). */
export function paintable(css: string): string {
  return CSSColor.parse(css)?.css ?? UNREADABLE;
}

function side(d: ThemeEditorDraft, s: ThemeSide): SwatchColors {
  const c = (r: ColorRole) => paintable(d.color(r, s));
  return { bg: c('bg'), ink: c('ink'), ink2: c('ink2'), ink3: c('ink3'), accents: [c('accent1'), c('accent2'), c('accent3')] };
}

/** A CSS font-family list for a role: the family quoted, then its fallback. */
export function fontStack(f: FontRole): string {
  return `"${f.family.replace(/["\\]/g, '')}", ${f.fallback}`;
}

export function swatchOf(theme: Theme): SwatchView {
  const d = new ThemeEditorDraft(theme);
  return { light: side(d, 'light'), dark: side(d, 'dark'), display: fontStack(theme.fonts.display), body: fontStack(theme.fonts.body) };
}

/** The distinct families, display first: "Fraunces · Source Sans 3 · JetBrains Mono". */
export function fontsLine(theme: Theme): string {
  return [...new Set(ROLES.map((r) => theme.fonts[r].family))].join(' · ');
}

export interface FaceSources {
  /** True when the file exists. */
  exists: (path: string) => boolean;
  /** The sage-film:// URL the renderer may load a file of `dir` from (undefined: not servable). */
  url: (dir: string, file: string) => string | undefined;
  /** talk.css's Manrope as [dir, file], if this install has it. */
  manrope?: [string, string] | undefined;
}

/** The woff2 files of a theme package (`fonts/<id>-<subset>-<weight>-<style>.woff2`) per role. */
export function fontFacesOf(theme: Theme, packagePath: string, src: FaceSources): FontFaceView[] {
  const out = new Map<string, FontFaceView>();
  for (const role of ROLES) {
    const f = theme.fonts[role];
    if (f.source === 'engine' && f.family === 'Manrope' && src.manrope) {
      const url = src.url(src.manrope[0], src.manrope[1]);
      if (url) out.set(url, { family: f.family, url, weight: ENGINE_WEIGHTS, style: 'normal' });
      continue;
    }
    if (f.source !== 'google' || !f.id) continue;
    const subset = f.subset ?? 'latin';
    for (const weight of f.weights ?? [400]) {
      for (const style of f.styles ?? ['normal']) {
        const file = `fonts/${f.id}-${subset}-${weight}-${style}.woff2`;
        if (!src.exists(join(packagePath, file))) continue;
        const url = src.url(packagePath, file);
        if (url) out.set(url, { family: f.family, url, weight: String(weight), style });
      }
    }
  }
  return [...out.values()];
}

export function cardOf(entry: ThemeEntry, faces: readonly FontFaceView[]): ThemeCardView {
  const t = entry.theme;
  return {
    id: entry.id, name: t.name, description: t.description ?? null, builtin: entry.builtin,
    fontsLine: fontsLine(t), fonts: t.fonts, swatch: swatchOf(t), faces,
  };
}

export function editorViewOf(entryId: string, draft: ThemeEditorDraft, saving: boolean, faces: readonly FontFaceView[]): ThemeEditorView {
  const t = draft.theme;
  const colors = (s: ThemeSide) => Object.fromEntries(ThemeEditorDraft.colorRoles.map((r) => [r, draft.color(r, s)])) as Record<ColorRole, string>;
  return {
    entryId, name: t.name, description: t.description ?? '', colors: { light: colors('light'), dark: colors('dark') },
    fonts: t.fonts, type: draft.type, swatch: swatchOf(t), warnings: draft.contrastWarnings, saving, faces,
  };
}
