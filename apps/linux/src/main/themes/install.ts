// The theme library, theme editor and font picker (Phase 7).
// Wires the feature into the app (TalkWindowModel+Themes.swift): the library controller, the
// editor and the font picker, their command handlers, and opening a .talktheme from the desktop.
import { shell } from 'electron';
import { describeEditError } from '@sage/app-core/fonts';
import { themeService, type ThemeService } from '@sage/app-core/theme-protocol';
import type { App } from '../app.ts';
import { electronThemeDialogs } from './dialogs.ts';
import { EditorController } from './editor-controller.ts';
import { FontController } from './font-controller.ts';
import { engineManrope, isThemePackage, standardLibrary } from './library.ts';
import { ThemesController } from './themes-controller.ts';

export interface ThemesFeature {
  themes: ThemesController;
  editor: EditorController;
  fonts: FontController;
  /** Opens (or focuses) the Themes window. */
  show(): void;
}

const features = new WeakMap<App, ThemesFeature>();

/** The installed feature (the self-test drives it directly, as the Mac one drives AppThemes.model). */
export function themesOf(app: App): ThemesFeature | undefined {
  return features.get(app);
}

const WINDOW = { view: 'themes', width: 980, height: 640, minWidth: 840, minHeight: 520, title: 'Themes' } as const;

export function installThemes(app: App): void {
  const services = new WeakMap<object, ThemeService>();
  /** The open talk's sidecar, when it can take theme and font calls (canEdit, as on the Mac). */
  const service = (): ThemeService | undefined => {
    const client = app.store.state.editing.canEdit ? app.sidecar.current?.client : undefined;
    if (!client) return undefined;
    const known = services.get(client);
    if (known) return known;
    const s = themeService(client);
    services.set(client, s);
    return s;
  };
  const edits = app.editing.edits;
  const themes = new ThemesController({
    store: app.store, service, edits, roots: app.opts.appRoots, manrope: engineManrope(app.locator),
    dialogs: electronThemeDialogs(() => app.views.get('themes') ?? app.window),
  }, standardLibrary(app.locator, app.dirs.themeLibrary, (p) => shell.trashItem(p)));
  const editor = new EditorController(themes);
  const fonts = new FontController({
    themes, editor, service, edits,
    formatTarget: () => (app.editing.formatTarget ? app.store.state.editing.selection?.id : undefined),
    setFontFamily: async (id, fontFamily) => {
      const r = await app.editing.apply({ op: 'setStyle', args: { id, style: { fontFamily } } });
      return r ? undefined : edits.lastError ?? 'The font was added, but could not be set on the text.';
    },
  });
  const show = () => { themes.reload(); app.openView(WINDOW); };
  features.set(app, { themes, editor, fonts, show });

  // A talk closing takes the element picker's target with it.
  app.talk.addHooks({ closed: () => { if (fonts.state?.owner === 'element') fonts.close(); } });

  // A .talktheme from the file manager (argv, a second instance): into the library, then the window.
  const openTalk = app.openPath.bind(app);
  app.openPath = async (path: string) => {
    if (!isThemePackage(path)) return openTalk(path);
    if (themes.importPath(path)) show();
    else app.store.set('error', app.store.state.themes.error ?? 'The theme could not be imported.');
  };

  registerCommands(app, { themes, editor, fonts, show });
}

function registerCommands(app: App, f: ThemesFeature): void {
  const { themes, editor, fonts } = f;
  /** Library failures go to the Themes window's footer, not the talk window's banner. */
  const footer = <T>(fn: (m: T) => unknown) => async (m: T) => {
    try { await fn(m); } catch (e) { themes.showError(describeEditError(e)); }
  };
  /** Element picker failures show in the picker. */
  const picker = <T>(fn: (m: T) => unknown) => async (m: T) => {
    try { await fn(m); } catch (e) {
      if (fonts.state) fonts.showError(describeEditError(e));
      else app.store.set('error', describeEditError(e));
    }
  };
  app.commands
    .on('themes.show', () => f.show())
    .on('themes.reload', () => themes.reload())
    .on('themes.select', (m) => themes.select(m.id))
    .on('themes.import', footer(() => themes.importDialog()))
    .on('theme.apply', footer((m) => themes.apply(m.id)))
    .on('theme.extract', footer((m) => themes.saveCurrentTalk(m.name)))
    .on('theme.edit', footer((m) => editor.open(m.id)))
    .on('theme.duplicate', footer((m) => themes.duplicate(m.id)))
    .on('theme.export', footer((m) => themes.exportDialog(m.id)))
    .on('theme.reveal', footer((m) => themes.reveal(m.id)))
    .on('theme.delete', footer((m) => themes.deleteConfirmed(m.id)))
    .on('theme.validate', footer((m) => themes.validate(m.id)))
    .on('theme.editor.set', footer((m) => editor.setText(m.name, m.description)))
    .on('theme.editor.color', footer((m) => editor.setColor(m.role, m.side, m.css)))
    .on('theme.editor.preset', footer((m) => editor.setPreset(m.role, m.index)))
    .on('theme.editor.type', footer((m) => editor.setType(m.scale)))
    .on('theme.editor.resetType', footer(() => editor.resetType()))
    .on('theme.editor.save', footer(() => editor.save()))
    .on('theme.editor.close', () => { fonts.closeEditorPicker(); editor.close(); })
    .on('fonts.picker.open', picker((m) => fonts.open(m.owner)))
    .on('fonts.picker.query', (m) => fonts.setQuery(m.query))
    .on('fonts.picker.category', (m) => fonts.setCategory(m.category))
    .on('fonts.picker.pick', picker((m) => fonts.pick(m.id)))
    .on('fonts.picker.close', () => fonts.close())
    .on('fonts.list', picker(() => fonts.listEmbedded()));
}
