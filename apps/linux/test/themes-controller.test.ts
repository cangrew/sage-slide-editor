import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ThemeLibrary, readTheme } from '@sage/app-core/theme-library';
import { STANDARD_TYPE_SCALE } from '@sage/app-core/theme-protocol';
import { Store } from '../src/main/state/store.ts';
import { FilmRoots } from '../src/main/films/film-roots.ts';
import { initialState, type AppState } from '../src/shared/state.ts';
import { ThemesController, describeValidation, type ThemeDialogs } from '../src/main/themes/themes-controller.ts';
import { EditorController, clampedType } from '../src/main/themes/editor-controller.ts';
import { FontController } from '../src/main/themes/font-controller.ts';
import { FakeEdits, FakeThemeService, builtinsDir } from '../../../packages/app-core/test/support/fake-theme-service.ts';

interface Rig {
  store: Store<AppState>;
  service: FakeThemeService;
  edits: FakeEdits;
  themes: ThemesController;
  editor: EditorController;
  fonts: FontController;
  styled: [string, string][];
  dialogs: { confirm: boolean; exportTo: string | undefined; imports: string[]; revealed: string[] };
  dir: string;
  connected: { value: boolean };
}

let rig: Rig;

function makeRig(): Rig {
  const dir = mkdtempSync(join(tmpdir(), 'linux-themes-ctl-'));
  const store = new Store<AppState>(initialState);
  const service = new FakeThemeService();
  const edits = new FakeEdits();
  const connected = { value: true };
  const d = { confirm: true, exportTo: undefined as string | undefined, imports: [] as string[], revealed: [] as string[] };
  const dialogs: ThemeDialogs = {
    chooseImports: async () => d.imports,
    chooseExport: async () => d.exportTo,
    confirmDelete: async () => d.confirm,
    reveal: (p) => { d.revealed.push(p); },
  };
  const svc = () => (connected.value ? service : undefined);
  const themes = new ThemesController({ store, service: svc, edits, roots: new FilmRoots(), dialogs, manrope: undefined },
    new ThemeLibrary({ userDirectory: join(dir, 'Themes'), builtinDirectory: builtinsDir }));
  const editor = new EditorController(themes);
  const styled: [string, string][] = [];
  const fonts = new FontController({
    themes, editor, service: svc, edits, formatTarget: () => 't-g',
    setFontFamily: async (id, family) => { styled.push([id, family]); return undefined; },
  });
  return { store, service, edits, themes, editor, fonts, styled, dialogs: d, dir, connected };
}

beforeEach(() => { rig = makeRig(); });
afterEach(() => { rig.fonts.close(); rmSync(rig.dir, { recursive: true, force: true }); });

describe('ThemesController', () => {
  it('mirrors the library into AppState with SAGE first and the first theme selected', () => {
    // Arrange, Act
    const t = rig.store.state.themes;
    // Assert
    expect(t.entries[0]?.id).toBe('sage');
    expect(t.entries.map((e) => e.id)).toEqual(expect.arrayContaining(['paper', 'slate', 'contrast']));
    expect(t.selectedId).toBe('sage');
    expect(t.canUseTalk).toBe(true);
  });

  it('applies a theme as an undoable edit and marks its card', async () => {
    // Arrange, Act
    const r = await rig.themes.apply('paper');
    // Assert
    expect(r?.edit.ok).toBe(true);
    expect(rig.edits.undoTitle).toBe('Undo Apply Theme “Paper”');
    expect(rig.store.state.themes.appliedId).toBe('paper');
    expect(rig.store.state.themes.status).toBe('Applied “Paper”.');
  });

  it('says to open a talk when no sidecar can take the call', async () => {
    // Arrange
    rig.connected.value = false;
    // Act
    await rig.themes.apply('paper');
    // Assert
    expect(rig.store.state.themes.error).toMatch(/^Applying “Paper”: Open a talk first/);
  });

  it('saves the talk\'s look under a default name when none is given', async () => {
    // Arrange, Act
    const e = await rig.themes.saveCurrentTalk('   ');
    // Assert
    expect(e?.theme.name).toBe('My Theme');
    expect(rig.store.state.themes.selectedId).toBe('my-theme');
  });

  it('exports with the .talktheme extension and deletes only after confirming', async () => {
    // Arrange
    const copy = rig.themes.duplicate('paper')!;
    rig.dialogs.exportTo = join(rig.dir, 'shared');
    // Act
    await rig.themes.exportDialog(copy.id);
    rig.dialogs.confirm = false;
    await rig.themes.deleteConfirmed(copy.id);
    const keptAfterCancel = existsSync(copy.path);
    rig.dialogs.confirm = true;
    await rig.themes.deleteConfirmed(copy.id);
    // Assert
    expect(existsSync(join(rig.dir, 'shared.talktheme', 'theme.json'))).toBe(true);
    expect(keptAfterCancel).toBe(true);
    expect(existsSync(copy.path)).toBe(false);
    expect(rig.store.state.themes.status).toBe('Moved “Paper Copy” to the Trash.');
  });

  it('refuses to delete a built-in in the footer', async () => {
    // Act
    await rig.themes.deleteConfirmed('sage');
    // Assert
    expect(rig.store.state.themes.error).toMatch(/is a built-in theme/);
  });

  it('imports each chosen package, renaming one whose id is taken', async () => {
    // Arrange
    rig.dialogs.imports = [join(builtinsDir, 'slate.talktheme/')];
    // Act
    await rig.themes.importDialog();
    // Assert
    expect(rig.store.state.themes.selectedId).toBe('slate-2');
    expect(rig.store.state.themes.status).toBe('Imported “Slate 2”.');
  });

  it('describes validation results for the status line', () => {
    expect(describeValidation('Paper', { ok: true, problems: [], missingFonts: [] })).toBe('“Paper” is a valid theme.');
    expect(describeValidation('Paper', { ok: true, problems: [], missingFonts: ['a', 'b'] })).toMatch(/2 font files are missing/);
    expect(describeValidation('X', { ok: false, problems: ['id: bad', 'name: empty'], missingFonts: [] })).toBe('“X” is not a valid theme: id: bad; name: empty');
  });
});

describe('EditorController', () => {
  it('edits a copy of a built-in ("Duplicate and Edit") and saves through theme.save', async () => {
    // Arrange
    rig.editor.open('paper');
    const id = rig.store.state.themes.editor!.entryId;
    // Act
    rig.editor.setText('Warm', '');
    rig.editor.setColor('accent1', 'light', '#112233');
    rig.editor.setType({ xl: 2, headingWeight: 880 });
    const saved = await rig.editor.save();
    // Assert
    expect(id).toBe('paper-copy');
    expect(saved?.theme.name).toBe('Warm');
    const t = readTheme(saved!.path);
    expect(t.light.accent1).toBe('#112233');
    expect(t.description).toBeUndefined();
    expect(t.type).toMatchObject({ xl: 8, headingWeight: 900 });
    expect(rig.store.state.themes.editor).toBeNull();
  });

  it('refuses to save without a name or without a talk', async () => {
    // Arrange
    rig.editor.open('paper');
    rig.editor.setText(' ', undefined);
    // Act, Assert
    await expect(rig.editor.save()).rejects.toThrow('Give the theme a name first.');
    rig.editor.setText('Named', undefined);
    rig.connected.value = false;
    await expect(rig.editor.save()).rejects.toThrow('Open a talk to save themes.');
  });

  it('applies the Linux presets and resets the type scale', () => {
    // Arrange
    rig.editor.open('paper');
    rig.editor.setType({ m: 100 });
    // Act
    rig.editor.setPreset('mono', 0);
    rig.editor.resetType();
    // Assert
    const v = rig.store.state.themes.editor!;
    expect(v.fonts.mono).toMatchObject({ family: 'DejaVu Sans Mono', source: 'system' });
    expect(v.type).toEqual(STANDARD_TYPE_SCALE);
  });
});

describe('clampedType', () => {
  it('holds sizes to 8...400, the weight to a step and the tracking to 0...1.5 by tenths', () => {
    // Act
    const t = clampedType(STANDARD_TYPE_SCALE, { xl: 999, cap: 1, headingWeight: 120, headingTracking: 1.73 });
    // Assert
    expect(t).toMatchObject({ xl: 400, cap: 8, headingWeight: 400, headingTracking: 1.5 });
  });
});

describe('FontController', () => {
  it('searches and gives an editor role the picked Google font', async () => {
    // Arrange
    rig.editor.open('paper');
    rig.fonts.open('display');
    rig.fonts.setQuery('lo');
    await rig.fonts['model']!.run('lo', undefined);
    // Act
    await rig.fonts.pick('lora');
    // Assert
    expect(rig.store.state.themes.picker).toBeNull();
    expect(rig.store.state.themes.editor!.fonts.display).toMatchObject({ family: 'Lora', source: 'google', id: 'lora', weights: [500, 600] }); // Paper's headings are 600
  });

  it('embeds a pick for an element (undoable) and sets it on the selected object', async () => {
    // Arrange
    rig.fonts.open('element');
    await rig.fonts['model']!.run('', undefined);
    // Act
    await rig.fonts.pick('lora');
    // Assert
    expect(rig.service.calls).toContain('add lora [400, 500, 600, 700]');
    expect(rig.edits.undoTitle).toBe('Undo Add Font “Lora”');
    expect(rig.styled).toEqual([['t-g', 'Lora, Georgia, "Times New Roman", serif']]);
    expect(rig.store.state.themes.picker).toBeNull();
  });

  it('lists the talk\'s embedded fonts for the element picker and keeps the sheet open on failure', async () => {
    // Arrange
    rig.fonts.open('element');
    await rig.fonts.listEmbedded();
    rig.service.fail = { code: -32031, message: 'no network' };
    // Act
    await rig.fonts.pick('lora');
    // Assert
    const p = rig.store.state.themes.picker!;
    expect(p.embedded.map((f) => f.id)).toEqual(['lora']);
    expect(p.target).toBe('t-g');
    expect(p.busy).toBe(false);
    expect(p.pickError).toMatch(/no network/);
  });
});
