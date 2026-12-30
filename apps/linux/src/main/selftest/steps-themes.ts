// Self-test: themes on a temp copy of the talk, with a temp theme library, never the user's
// (SelfTestThemes.swift): apply the built-in Paper theme, check theme.css, the embedded fonts,
// the undo title and the reloaded canvas; save the talk's look as a library theme; draw the
// Themes window and the theme editor (and save an edit); undo the theme and check theme.css is
// byte-identical; then the format bar's font picker embeds Fraunces and sets it on #t-g, undoably.
// Writes themes-canvas.png, themes-window.png, theme-editor.png, themes-font-picker.png, themes.txt.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ThemeLibrary, readTheme } from '@sage/app-core/theme-library';
import type { WebContents } from 'electron';
import type { App } from '../app.ts';
import { themesOf, type ThemesFeature } from '../themes/install.ts';
import { sleep, waitFor, type FeatureSteps, type SelfTestContext } from './runner.ts';
import { booted, canvasCall, goToHold, shot, tempCopy } from './steps-canvas.ts';
import { captureRetrying } from '../platform/capture.ts';

const DISPLAY_JS = "return getComputedStyle(document.documentElement).getPropertyValue('--display')";
const FRAUNCES_JS = "await document.fonts.ready; return document.fonts.check('700 60px Fraunces')";
const SETTLE_MS = 400;

export const themesSteps: FeatureSteps = {
  afterEdit: [['themes', async (app, ctx, source) => {
    if (!source || app.store.state.document.talk?.kind !== 'beatFormat') return;
    const f = themesOf(app);
    if (!ctx.check(!!f, 'themes: the feature is installed')) return;
    await themesStep(app, f!, ctx, source);
  }]],
};

async function themesStep(app: App, f: ThemesFeature, ctx: SelfTestContext, source: string): Promise<void> {
  const base = mkdtempSync(join(tmpdir(), 'sage-selftest-themes-'));
  const { copy, remove } = tempCopy(source, 'themes');
  const saved = f.themes.library;
  const log: string[] = [];
  try {
    f.themes.useLibrary(new ThemeLibrary({ userDirectory: join(base, 'Themes'), ...(saved.builtinDirectory ? { builtinDirectory: saved.builtinDirectory } : {}) }));
    const ids = f.themes.model.state.entries.map((e) => e.id);
    ctx.check(ids[0] === 'sage' && ids.length >= 4, `themes: the library lists the built-ins (${ids.join(', ')})`);
    await run(app, f, ctx, copy, log);
  } finally {
    f.fonts.close();
    f.editor.close();
    app.views.get('themes')?.close();
    f.themes.useLibrary(saved);
    ctx.write('themes.txt', log.join('\n') + '\n');
    remove();
    rmSync(base, { recursive: true, force: true });
  }
}

async function run(app: App, f: ThemesFeature, ctx: SelfTestContext, copy: string, log: string[]): Promise<void> {
  const { themes } = f;
  await app.openPath(copy);
  const opened = await waitFor(60, () => booted(app) && app.store.state.document.talk?.root.endsWith('/talk') === true && themes.canUseTalk);
  if (!ctx.check(opened, 'themes: temp copy opened')) return;
  const cssPath = join(copy, 'theme.css');
  const before = readFileSync(cssPath);
  const film = app.canvas.filmHost!;

  // Apply Paper.
  const ready = film.readyCount;
  const r = await themes.apply('paper');
  const st = app.store.state.themes;
  log.push(`apply: changed ${JSON.stringify(r?.edit.changed ?? [])}, ok ${r?.edit.ok ?? false}, status ${st.status ?? st.error ?? '-'}`);
  ctx.check(r?.edit.ok === true && r.fonts.length === 8, `themes: Paper applied and the talk rebuilt (${st.error ?? 'ok'})`);
  const css = readFileSync(cssPath, 'utf8');
  ctx.check(css.startsWith('/* sage-fonts:begin') && css.includes('--display: Fraunces') && css.endsWith(before.toString('utf8')),
    'themes: theme.css gained the generated blocks on top and kept the talk\'s own rules');
  const fonts = existsSync(join(copy, 'assets/fonts')) ? readdirSync(join(copy, 'assets/fonts')).filter((n) => n.endsWith('.woff2')) : [];
  ctx.check(fonts.length === 8, `themes: 8 woff2 files embedded in assets/fonts (${fonts.length})`);
  ctx.check(app.editing.edits.undoTitle === 'Undo Apply Theme “Paper”', `themes: Edit > ${app.editing.edits.undoTitle}`);
  ctx.check(st.appliedId === 'paper', 'themes: the Paper card is marked as applied');
  const reloaded = await waitFor(30, () => film.readyCount > ready);
  ctx.check(reloaded, 'themes: the canvas reloaded after applying');
  await sleep(SETTLE_MS);
  const shown = String(await canvasCall(app, DISPLAY_JS));
  const loaded = (await canvasCall(app, FRAUNCES_JS)) === true;
  log.push(`canvas --display: ${shown}; Fraunces loaded: ${loaded}`);
  ctx.check(shown.includes('Fraunces') && loaded, 'themes: the canvas uses the theme\'s embedded display font');
  const moved = await goToHold(app, 4);
  await sleep(SETTLE_MS);
  log.push(`hold 4: ${moved}, t ${app.store.state.playback.t}`);
  await repaintedShot(app, ctx, 'themes-canvas.png');

  const v = await themes.validate('paper');
  log.push(`validate paper: ok ${v?.ok ?? false}, missing ${v?.missingFonts.length ?? '-'}`);
  ctx.check(v?.ok === true && v.missingFonts.length === 0, `themes: theme.validate accepts Paper (${app.store.state.themes.status ?? '-'})`);

  // Save the talk's look into the (temp) library.
  const look = await themes.saveCurrentTalk('Selftest Look');
  log.push(`saved: ${look?.path ?? app.store.state.themes.error ?? '-'}`);
  ctx.check(look?.theme.fonts.display.family === 'Fraunces' && existsSync(join(look.path, 'fonts/fraunces-latin-700-normal.woff2')),
    'themes: Save Current Talk\'s Theme wrote a package with its fonts');
  await windowShots(app, f, ctx, look?.id, log);

  // Undo.
  const ready2 = film.readyCount;
  await app.dispatch({ type: 'edit.undo' });
  ctx.check(readFileSync(cssPath).equals(before), 'themes: undo restored theme.css byte for byte');
  await waitFor(30, () => film.readyCount > ready2);
  await sleep(SETTLE_MS);
  const back = String(await canvasCall(app, DISPLAY_JS));
  log.push(`after undo --display: ${back}`);
  ctx.check(back.includes('Manrope'), 'themes: after undo the canvas is back to Manrope');

  await fontPickerStep(app, f, ctx, copy, log);
  await importStep(app, f, ctx, log);
}

/** A canvas snapshot after asking the hidden film for a fresh frame (a hidden window may keep an old one). */
async function repaintedShot(app: App, ctx: SelfTestContext, name: string): Promise<void> {
  const wc = app.canvas.filmHost?.contents as unknown as { invalidate?: () => void } | undefined;
  wc?.invalidate?.();
  await sleep(SETTLE_MS);
  await shot(app, ctx, name);
}

/** A hidden window hands back its last frame: the first capture asks for a new one, the second gets it. */
async function freshCapture(wc: WebContents, ctx: SelfTestContext, name: string): Promise<void> {
  await captureRetrying(async () => wc.capturePage());
  await sleep(SETTLE_MS);
  const img = await captureRetrying(async () => wc.capturePage());
  if (!img.isEmpty()) ctx.write(name, img.toPNG());
}

/** The Themes window, then the editor for the saved theme (an accent changed and saved). */
async function windowShots(app: App, f: ThemesFeature, ctx: SelfTestContext, savedId: string | undefined, log: string[]): Promise<void> {
  f.show();
  const w = app.views.get('themes');
  if (!ctx.check(!!w, 'themes: the Themes window opened')) return;
  const js = (code: string) => w!.webContents.executeJavaScript(code, true) as Promise<unknown>;
  const cards = await waitFor(20, async () => Number(await js("document.querySelectorAll('.theme-card[data-id]').length")) >= 5);
  await js('document.fonts.ready.then(() => true)');
  await sleep(SETTLE_MS);
  ctx.check(cards, 'themes: the window shows a card per theme');
  const capture = (name: string) => freshCapture(w!.webContents, ctx, name);
  await capture('themes-window.png');
  if (!savedId) return;
  await app.dispatch({ type: 'theme.edit', id: savedId });
  const sheet = await waitFor(10, async () => (await js("!!document.querySelector('.theme-editor')")) === true);
  ctx.check(sheet && f.editor.currentDraft?.theme.id === savedId, 'themes: the theme editor opened for the saved theme');
  await sleep(SETTLE_MS);
  await capture('theme-editor.png');
  await app.dispatch({ type: 'theme.editor.color', role: 'accent1', side: 'light', css: '#c0392b' });
  await app.dispatch({ type: 'theme.editor.type', scale: { xl: 1000, headingWeight: 680 } });
  await app.dispatch({ type: 'theme.editor.save' });
  const closed = await waitFor(60, () => app.store.state.themes.editor === null);
  const entry = f.themes.model.state.entries.find((e) => e.id === savedId);
  const t = entry ? readTheme(entry.path) : undefined;
  log.push(`editor save: accent1 ${t?.light.accent1 ?? '-'}, xl ${t?.type?.xl ?? '-'}, weight ${t?.type?.headingWeight ?? '-'}, error ${app.store.state.themes.error ?? 'none'}`);
  ctx.check(closed && t?.light.accent1 === '#c0392b' && t.type?.xl === 400 && t.type.headingWeight === 700,
    'themes: the editor saved the new accent, with the title size held to 400 and the weight to a step');
}

/** The format bar's Font button: pick Fraunces for the title headline. */
async function fontPickerStep(app: App, f: ThemesFeature, ctx: SelfTestContext, copy: string, log: string[]): Promise<void> {
  await goToHold(app, 1);
  await sleep(SETTLE_MS);
  await app.dispatch({ type: 'canvas.selectObject', id: 't-g' });
  if (!ctx.check(app.store.state.editing.selection?.id === 't-g', `fonts: #t-g selected (${app.store.state.editing.selection?.id ?? '-'})`)) return;
  await app.dispatch({ type: 'fonts.picker.open', owner: 'element' });
  const p = () => app.store.state.themes.picker;
  const listed = await waitFor(60, () => (p()?.results.length ?? 0) > 0 && !p()?.searching);
  ctx.check(listed && p()?.target === 't-g', `fonts: the Font button's picker lists Google fonts for #t-g (${p()?.error ?? 'ok'})`);
  await app.dispatch({ type: 'fonts.picker.query', query: 'Fraunces' });
  // The suggested list may hold Fraunces already: wait for the search's own answer (best match first).
  await waitFor(30, () => p()?.query === 'Fraunces' && !p()?.searching && p()?.results[0]?.id === 'fraunces');
  const found = !!p()?.results.some((x) => x.id === 'fraunces');
  const drawn = "!!document.querySelector('.font-picker-item') && document.querySelector('.font-picker-search').value === 'Fraunces'";
  const ok = await waitFor(10, async () => (await app.window?.webContents.executeJavaScript(drawn, true)) === true);
  const dom = await app.window?.webContents.executeJavaScript("[document.querySelectorAll('.font-picker-item').length, document.querySelector('.font-picker-search')?.value, document.visibilityState].join(' ')", true);
  log.push(`picker drawn ${ok}: ${String(dom)}; first results ${p()?.results.slice(0, 3).map((x) => x.id).join(', ')}`);
  if (app.window) await freshCapture(app.window.webContents, ctx, 'themes-font-picker.png');
  if (!ctx.check(found, 'fonts: fonts.search found Fraunces in the catalog')) return;
  const ready = app.canvas.filmHost!.readyCount;
  await app.dispatch({ type: 'fonts.picker.pick', id: 'fraunces' });
  const done = await waitFor(120, () => p() === null || !!p()?.pickError);
  const err = p()?.pickError ?? null;
  const scene = join(copy, 'scenes/line.html');
  const styled = await waitFor(20, () => /font-family: ?Fraunces/.test(readFileSync(scene, 'utf8')));
  const faces = readFileSync(join(copy, 'theme.css'), 'utf8');
  const has400 = faces.includes('assets/fonts/fraunces-latin-400-normal.woff2');
  const titles = app.editing.edits.undoStack.map((u) => u.title);
  log.push(`font: error ${err ?? 'none'}, undo stack ${JSON.stringify(titles)}`);
  ctx.check(done && !err && styled && has400, `fonts: Fraunces embedded (fonts.add) and set on #t-g (${err ?? 'ok'}; style in scene ${styled}, 400 face in theme.css ${has400})`);
  ctx.check(titles.slice(-2)[0] === 'Add Font “Fraunces”', `fonts: adding the font is undoable (${JSON.stringify(titles)})`);
  await waitFor(30, () => app.canvas.filmHost!.readyCount > ready);
}

/** A .talktheme opened from the desktop goes into the library and shows the window. */
async function importStep(app: App, f: ThemesFeature, ctx: SelfTestContext, log: string[]): Promise<void> {
  const paper = f.themes.model.state.entries.find((e) => e.id === 'paper');
  if (!paper) return;
  const before = f.themes.model.state.entries.length;
  await app.openPath(`${paper.path}/`);
  const s = f.themes.model.state;
  log.push(`import: ${s.entries.length - before} new, selected ${s.selectedID ?? '-'}, status ${s.status ?? s.error ?? '-'}`);
  ctx.check(s.entries.length === before + 1 && s.selectedID === 'paper-2' && app.store.state.document.talk !== null,
    'themes: opening a .talktheme imports it as a copy ("Paper 2") and keeps the talk open');
}
