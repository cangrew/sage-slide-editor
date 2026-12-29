import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readTheme } from '@sage/app-core/theme-library';
import { FONT_CATEGORIES } from '@sage/app-core/fonts';
import type { Theme } from '@sage/app-core/theme-protocol';
import { cardOf, editorViewOf, fontFacesOf, fontStack, fontsLine, paintable, swatchOf } from '../src/main/themes/views.ts';
import { ThemeEditorDraft } from '@sage/app-core/themes-model';
import { FONT_CATEGORY_LIST, FONT_PRESETS } from '../src/shared/state/themes.ts';
import { isThemePackage } from '../src/main/themes/library.ts';
import { builtinsDir } from '../../../packages/app-core/test/support/fake-theme-service.ts';

const paper: Theme = readTheme(join(builtinsDir, 'paper.talktheme'));
const sage: Theme = readTheme(join(builtinsDir, 'sage.talktheme'));
const temp = mkdtempSync(join(tmpdir(), 'linux-themes-'));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

const urlOf = (dir: string, file: string) => `sage-film://t1/${file}?dir=${encodeURIComponent(dir)}`;

describe('paintable', () => {
  it('formats readable colours and paints unreadable ones grey', () => {
    // Arrange, Act, Assert
    expect(paintable('#FFF')).toBe('#ffffff');
    expect(paintable('rgba(0, 0, 0, 0.5)')).toBe('rgba(0, 0, 0, 0.5)');
    expect(paintable('hsl(10 20% 30%)')).toBe('#808080');
  });
});

describe('swatchOf', () => {
  it('lets the dark passage inherit unset accents from the slides', () => {
    // Arrange
    const { accent1: _a, ...dark } = paper.dark;
    const theme: Theme = { ...paper, dark };
    // Act
    const s = swatchOf(theme);
    // Assert
    expect(s.dark.accents[0]).toBe(paintable(paper.light.accent1));
    expect(s.light.bg).toBe(paintable(paper.light.bg));
    expect(s.display).toBe(fontStack(paper.fonts.display));
  });
});

describe('fontsLine', () => {
  it('lists each family once, display first', () => {
    // Arrange
    const same: Theme = { ...sage, fonts: { ...sage.fonts, body: sage.fonts.display } };
    // Act, Assert
    expect(fontsLine(paper)).toBe('Fraunces · Source Sans 3 · JetBrains Mono');
    expect(fontsLine(same)).toBe(`${sage.fonts.display.family} · ${sage.fonts.mono.family}`);
  });
});

describe('fontFacesOf', () => {
  it('loads every embedded weight of the Google roles that exists in the package', () => {
    // Arrange
    const dir = join(builtinsDir, 'paper.talktheme');
    // Act
    const faces = fontFacesOf(paper, dir, { exists: existsSync, url: urlOf });
    // Assert
    expect(faces).toHaveLength(8);
    expect(faces).toContainEqual({ family: 'Fraunces', url: urlOf(dir, 'fonts/fraunces-latin-700-normal.woff2'), weight: '700', style: 'normal' });
  });

  it('skips missing files and uses the engine Manrope for engine roles', () => {
    // Arrange
    const pkg = join(temp, 'x.talktheme');
    mkdirSync(join(pkg, 'fonts'), { recursive: true });
    writeFileSync(join(pkg, 'fonts/fraunces-latin-600-normal.woff2'), '');
    const theme: Theme = { ...paper, fonts: { ...paper.fonts, body: FONT_PRESETS.body[1]!, mono: FONT_PRESETS.mono[0]! } };
    // Act
    const faces = fontFacesOf(theme, pkg, { exists: existsSync, url: urlOf, manrope: ['/engine', 'manrope-latin.woff2'] });
    // Assert
    expect(faces.map((f) => [f.family, f.weight])).toEqual([['Fraunces', '600'], ['Manrope', '400 700']]);
  });
});

describe('cardOf and editorViewOf', () => {
  it('describes a library entry for the card grid', () => {
    // Arrange
    const entry = { theme: paper, path: '/p', builtin: true, id: 'paper' };
    // Act
    const c = cardOf(entry, []);
    // Assert
    expect(c).toMatchObject({ id: 'paper', name: 'Paper', builtin: true, fontsLine: 'Fraunces · Source Sans 3 · JetBrains Mono' });
  });

  it('gives the editor every colour per side and the contrast warnings', () => {
    // Arrange
    const draft = new ThemeEditorDraft(paper).setColor('ink', 'light', paper.light.bg);
    // Act
    const v = editorViewOf('mine', draft, true, []);
    // Assert
    expect(v.colors.light.ink).toBe(paper.light.bg);
    expect(Object.keys(v.colors.dark)).toHaveLength(9);
    expect(v.warnings[0]).toMatch(/^Slides: text is 1\.0:1/);
    expect(v.saving).toBe(true);
  });
});

describe('shared constants', () => {
  it('keeps the picker categories in step with app-core', () => {
    expect([...FONT_CATEGORY_LIST]).toEqual([...FONT_CATEGORIES]);
  });

  it('recognises theme packages opened from the desktop', () => {
    expect(isThemePackage('/a/Paper.talktheme')).toBe(true);
    expect(isThemePackage('/a/Paper.talktheme/')).toBe(true);
    expect(isThemePackage('/a/My Talk.talk')).toBe(false);
  });
});
