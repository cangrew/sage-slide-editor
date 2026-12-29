import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CSSColor } from '../src/css-color.ts';
import { ThemeLibrary, readTheme } from '../src/theme-library.ts';
import { ThemeEditorDraft, ThemesModel } from '../src/themes-model.ts';
import { ThemeErrorCode, fontInfo } from '../src/theme-protocol.ts';
import { FakeEdits, FakeThemeService, builtinsDir } from './support/fake-theme-service.ts';
import { tempDir } from './support/temp.ts';

const pkg = (n: string) => join(builtinsDir, `${n}.talktheme`);

function tempLibrary(): ThemeLibrary {
  return new ThemeLibrary({ userDirectory: join(tempDir('sage-themes-'), 'user'), builtinDirectory: builtinsDir });
}

describe('ThemesModel', () => {
  it('lists the library and selects the first theme', () => {
    const m = new ThemesModel(tempLibrary());
    expect(m.state.entries.map((e) => e.id)).toEqual(['sage', 'contrast', 'paper', 'slate']);
    expect(m.state.selectedID).toBe('sage');
    expect(m.selected?.id).toBe('sage');
    m.select('slate');
    expect(m.selected?.id).toBe('slate');
    m.select('gone');
    m.reload();
    expect(m.state.selectedID).toBe('sage');
  });

  it('applies undoably and saves through the sidecar', async () => {
    const fake = new FakeThemeService();
    const edits = new FakeEdits();
    const m = new ThemesModel(tempLibrary(), { service: () => fake, edits });
    const states: boolean[] = [];
    m.subscribe(() => states.push(m.state.busy));
    const paper = m.state.entries.find((e) => e.id === 'paper')!;
    const r = await m.apply(paper);
    expect(r?.theme.id).toBe('paper');
    expect(edits.undoTitle).toBe('Undo Apply Theme “Paper”');
    expect(m.state.appliedID).toBe('paper');
    expect(m.state.status).toBe('Applied “Paper”.');
    expect(states).toContain(true);
    expect(m.state.busy).toBe(false);
    edits.undo();
    expect(edits.redoTitle).toBe('Redo Apply Theme “Paper”');

    const saved = await m.saveCurrentTalk('My Look');
    expect(saved).toMatchObject({ id: 'my-look', builtin: false });
    expect(m.state.selectedID).toBe('my-look');
    expect(m.state.status).toBe('Saved “My Look” to the library.');
    const draft = new ThemeEditorDraft(saved!.theme).update({ name: 'My Look 2' }).setColor('accent1', 'light', '#ff0000');
    const again = await m.save(draft, saved!);
    expect(again?.theme.name).toBe('My Look 2');
    expect(again?.id).toBe('my-look');
    expect(readTheme(saved!.path).light.accent1).toBe('#ff0000');
    expect(fake.calls).toEqual(['apply paper.talktheme', 'extract My Look', 'save my-look.talktheme']);
    // Built-ins are not saved over.
    expect(await m.save(draft, paper)).toBeUndefined();
    expect(m.state.error).toContain('built-in');
  });

  it('keeps the id when a draft renames the theme', async () => {
    const fake = new FakeThemeService();
    const m = new ThemesModel(tempLibrary(), { service: () => fake });
    const saved = (await m.saveCurrentTalk('Keep'))!;
    const draft = new ThemeEditorDraft({ ...saved.theme, id: 'other', name: 'Renamed' });
    const out = await m.save(draft, saved);
    expect(out?.id).toBe('keep');
    expect(readTheme(saved.path).id).toBe('keep');
  });

  it('reports the sidecar failing, and no talk being open', async () => {
    const fake = new FakeThemeService();
    fake.fail = { code: ThemeErrorCode.themeInvalid, message: 'light.bg: bad' };
    const m = new ThemesModel(tempLibrary(), { service: () => fake });
    expect(await m.apply(m.state.entries[0]!)).toBeUndefined();
    expect(m.state.error).toBe('Applying “SAGE”: light.bg: bad');
    const none = new ThemesModel(tempLibrary());
    expect(await none.saveCurrentTalk('x')).toBeUndefined();
    expect(none.state.error).toContain("Saving the talk's theme: Open a talk first");
    expect(none.canUseTalk).toBe(false);
    expect(await none.apply(none.state.entries[0]!)).toBeUndefined();
    expect(none.state.error).toContain('Open a talk first');
    expect(m.canUseTalk).toBe(true);
  });

  it('says so when the talk already uses the theme, or the rebuild failed', async () => {
    const fake = new FakeThemeService();
    const m = new ThemesModel(tempLibrary(), { service: () => fake });
    const sage = m.state.entries[0]!;
    fake.applyTheme = async () => ({ theme: sage.theme, fonts: [], edit: { inverse: { patches: [], digests: {} }, changed: [], ok: true, diagnostics: [] } });
    await m.apply(sage);
    expect(m.state.status).toBe('The talk already uses “SAGE”.');
    fake.applyTheme = async () => ({ theme: sage.theme, fonts: [], edit: { inverse: { patches: [], digests: {} }, changed: ['theme.css'], ok: false, diagnostics: [] } });
    await m.apply(sage);
    expect(m.state.status).toBe('Applied “SAGE”, but the rebuild failed.');
  });

  it('imports, duplicates, exports and deletes', async () => {
    const trashed: string[] = [];
    const lib = new ThemeLibrary({ userDirectory: join(tempDir('t-'), 'user'), builtinDirectory: builtinsDir, trash: async (p) => { trashed.push(p); rmSync(p, { recursive: true }); } });
    const m = new ThemesModel(lib);
    const imported = m.importPackage(pkg('paper'));
    expect(imported?.id).toBe('paper-2');
    expect(m.state).toMatchObject({ selectedID: 'paper-2', status: 'Imported “Paper 2”.', error: undefined });
    expect(m.importPackage(lib.userDirectory)).toBeUndefined();
    expect(m.state.error).toMatch(/^Importing user: This is not a SAGE theme/);

    const copy = m.duplicate(m.state.entries.find((e) => e.id === 'sage')!);
    expect(copy?.id).toBe('sage-copy');
    expect(m.state.selectedID).toBe('sage-copy');
    expect(m.duplicate({ ...copy!, path: join(lib.userDirectory, 'missing.talktheme') })).toBeUndefined();
    expect(m.state.error).toMatch(/^Duplicating: /);

    const dest = join(tempDir('x-'), 'out.talktheme');
    m.export(copy!, dest);
    expect(m.state.status).toBe('Exported “SAGE Copy”.');
    m.export(copy!, dest); // replaces
    expect(existsSync(join(dest, 'theme.json'))).toBe(true);
    expect(JSON.parse(readFileSync(join(dest, 'theme.json'), 'utf8')).id).toBe('sage-copy');
    m.export(copy!, join(dest, 'theme.json', 'nested'));
    expect(m.state.error).toMatch(/^Exporting: /);

    await m.delete(copy!);
    expect(trashed).toEqual([copy!.path]);
    expect(m.state.entries.some((e) => e.id === 'sage-copy')).toBe(false);
    expect(m.state.selectedID).not.toBe('sage-copy');
    expect(m.state.status).toBe('Moved “SAGE Copy” to the Trash.');
    await m.delete(m.state.entries[0]!);
    expect(m.state.error).toContain('built-in');
  });
});

describe('ThemeEditorDraft', () => {
  const sage = () => new ThemeEditorDraft(readTheme(pkg('sage')));

  it('reads colors, inheriting an unset dark accent', () => {
    const d = sage();
    expect(d.color('bg', 'light')).toBe('#ffffff');
    expect(d.color('accent1', 'dark')).toBe('#0a84ff'); // the dark accent inherits
    const bare = d.update({ dark: { ...d.theme.dark, accent2: undefined } });
    expect(bare.color('accent2', 'dark')).toBe(d.theme.light.accent2);
  });

  it('sets colors without mutating, leaving an equal dark accent inherited', () => {
    const d = sage();
    const same = d.setColor('accent1', 'dark', '#0a84ff');
    expect(same.theme.dark.accent1).toBeUndefined(); // equal to light: stays inherited
    expect('accent1' in same.theme.dark).toBe(false);
    const green = same.setColor('accent1', 'dark', '#00ff00');
    expect(green.theme.dark.accent1).toBe('#00ff00');
    expect(d.theme.dark.accent1).not.toBe('#00ff00');
    expect(d.setColor('bg', 'dark', '#111111').theme.dark.bg).toBe('#111111');
    expect(d.setColor('bg', 'light', '#eeeeee').theme.light.bg).toBe('#eeeeee');
    expect(d.setColor('accent3', 'light', '#123456').theme.light.accent3).toBe('#123456');
    expect(d.theme.light.bg).toBe('#ffffff');
  });

  it('warns about text below WCAG AA contrast', () => {
    const d = sage();
    expect(d.contrastWarnings.length).toBeGreaterThan(0); // SAGE's ink-3 captions are light grey
    const low = d.setColor('ink2', 'light', '#eeeeee');
    expect(low.contrastWarnings.some((w) => w.startsWith('Slides: secondary text is'))).toBe(true);
    const dark = d.setColor('ink', 'dark', d.color('bg', 'dark'));
    expect(dark.contrastWarnings.some((w) => /^Dark passage: text is 1\.0:1 against the background/.test(w))).toBe(true);
    // A color that does not parse is skipped.
    const odd = d.setColor('bg', 'light', 'color-mix(in srgb, red, blue)');
    expect(odd.contrastWarnings.every((w) => !w.startsWith('Slides'))).toBe(true);
    const fine = d.setColor('ink3', 'light', '#000000').setColor('ink3', 'dark', '#ffffff');
    expect(fine.contrastWarnings.some((w) => w.includes('captions'))).toBe(false);
    expect(CSSColor.parse(d.color('ink', 'light'))).toBeDefined();
  });

  it('sets fonts, Google fonts for a role, and the type scale', () => {
    const d = sage();
    const lora = fontInfo({ id: 'lora', family: 'Lora', category: 'serif', weights: [400, 500, 600, 700] });
    const withLora = d.setGoogleFont('display', lora);
    expect(withLora.font('display')).toStrictEqual({
      family: 'Lora', fallback: 'Georgia, "Times New Roman", serif', source: 'google', id: 'lora', weights: [600, 700],
    });
    expect(withLora.setGoogleFont('mono', fontInfo({ id: 'x', family: 'X Mono', category: 'monospace', weights: [300] })).font('mono').weights).toEqual([300]);
    expect(d.font('body')).toBe(d.theme.fonts.body);
    expect(d.setFont('body', d.font('mono')).font('body')).toBe(d.font('mono'));
    // The heading weight comes from the type scale.
    const light = d.setType({ ...d.type, headingWeight: 500 }).setGoogleFont('display', lora);
    expect(light.font('display').weights).toEqual([400, 500]);
    expect(d.type.xl).toBe(124);
    const stripped = new ThemeEditorDraft((({ type: _t, ...rest }) => rest)(d.theme));
    expect(stripped.type.headingWeight).toBe(700);
    expect(stripped.setGoogleFont('display', lora).font('display').weights).toEqual([600, 700]);
  });

  it('titles roles for the editor', () => {
    expect(ThemeEditorDraft.colorRoles.map((r) => ThemeEditorDraft.colorTitle(r))).toEqual([
      'Background', 'Text', 'Secondary text', 'Captions', 'Lines', 'Panels', 'Accent', 'Accent 2', 'Accent 3',
    ]);
    expect(ThemeEditorDraft.fontRoles.map((r) => ThemeEditorDraft.fontRoleTitle(r))).toEqual(['Headings', 'Text', 'Code']);
  });
});
