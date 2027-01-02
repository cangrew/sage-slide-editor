// Wires the controllers together: the store, settings, sidecar, the talk, the canvas and
// editing (and, from later phases, Claude, themes, publish and presenting), the menu and the IPC.
// Each feature registers its own command handlers.
import { join } from 'node:path';
import { BrowserWindow, webContents, type Input, type WebContents } from 'electron';
import type { KeyValueStore } from '@sage/app-core/platform';
import type { LocatorInput } from '@sage/app-core/sidecar-locator';
import type { Command } from '../shared/commands.ts';
import { initialState, type AppState } from '../shared/state.ts';
import { CommandRegistry } from './commands.ts';
import { broadcastState, registerIpc } from './ipc.ts';
import { appDirs, type AppDirs } from './platform/app-dirs.ts';
import { electronDesktop } from './platform/desktop.ts';
import { settingsStore, SETTINGS_FILE } from './platform/settings.ts';
import { SidecarHost } from './sidecar/sidecar-host.ts';
import { Store } from './state/store.ts';
import { TalkController } from './talk/talk-controller.ts';
import type { FilmRoots } from './films/film-roots.ts';
import type { ThumbnailsApi } from './thumbs/api.ts';
import { FilmRouter } from './films/film-router.ts';
import { CanvasController } from './canvas/canvas-controller.ts';
import { EditingController } from './canvas/editing-controller.ts';
import { canvasScript } from './canvas/canvas-script.ts';
import { buildMenu } from './menu.ts';
import { createAppWindow, createTalkWindow, type AppView, type AppWindowOptions, type WindowPaths } from './window.ts';
import { installThumbs } from './thumbs/install.ts';
import { installClaude } from './claude/install.ts';
import { installThemes } from './themes/install.ts';
import { installPublish } from './publish/install.ts';
import { installPresent } from './present/install.ts';
import { installAnimations } from './animations/install.ts';
import { installMotion } from './motion/install.ts';
import { installBuild } from './build/install.ts';
import { setObjectEditHandler } from './build/clipboard.ts';

import { runSelfTest } from './selftest/index.ts';

/** A key as Electron's before-input-event reads it; true swallows it. */
export type KeyWatcher = (input: Pick<Input, 'type' | 'key'>) => boolean;

export interface AppOptions {
  /** Folders films may read: talk folders only (film partition). */
  roots: FilmRoots;
  /** Folders the app's own windows may read: thumbnails, material previews, theme fonts. */
  appRoots: FilmRoots;
  home: string;
  env: NodeJS.ProcessEnv;
  userData: string;
  resources: string | undefined;
  executable: string;
  paths: WindowPaths;
  log: (text: string) => void;
  /** SAGE_SELFTEST: the folder the self-test writes into. */
  selfTest: string | undefined;
}

export class App {
  readonly store = new Store<AppState>(initialState);
  readonly commands = new CommandRegistry();
  readonly settings: KeyValueStore;
  readonly dirs: AppDirs;
  readonly locator: LocatorInput;
  readonly sidecar: SidecarHost;
  readonly films = new FilmRouter();
  readonly talk: TalkController;
  readonly canvas: CanvasController;
  readonly editing: EditingController;
  window: BrowserWindow | undefined;
  /** Set by the thumbs feature once it is installed. */
  thumbnails: ThumbnailsApi | undefined;
  /** Every window of the React app (the talk window and the features' own), by view. */
  readonly views = new Map<AppView, BrowserWindow>();
  /** Logs only with SAGE_LOG=debug. */
  readonly debug: (text: string) => void;
  private readonly disposers: (() => void)[] = [];
  private readonly keyWatchers: KeyWatcher[] = [];
  private readonly watchedContents = new WeakSet<WebContents>();

  constructor(readonly opts: AppOptions) {
    this.debug = opts.env['SAGE_LOG'] === 'debug' ? opts.log : () => {};
    this.settings = settingsStore(join(opts.userData, SETTINGS_FILE), !!opts.selfTest, (e) => opts.log(`settings: ${e.message}`));
    this.dirs = appDirs(opts.env, opts.home);
    this.locator = { environment: opts.env, resources: opts.resources, executable: opts.executable, home: opts.home };
    this.sidecar = new SidecarHost({ locator: this.locator, dirs: this.dirs, log: opts.log });
    this.talk = new TalkController({
      store: this.store, settings: this.settings, sidecar: this.sidecar, locator: this.locator,
      desktop: electronDesktop(() => this.window),
    });
    this.canvas = new CanvasController({ store: this.store, roots: opts.roots, router: this.films, log: this.debug });
    this.editing = new EditingController({
      store: this.store, sidecar: this.sidecar, canvas: this.canvas,
      script: () => canvasScript(this.locator),
      nativeUndo: (target, redo) => this.nativeUndo(target, redo),
      textFieldFocused: () => this.textFieldFocused(),
    });
    this.canvas.setListener(this.editing);
    // Order matters: editing learns of an open before the canvas loads the film.
    this.talk.addHooks(this.editing);
    this.talk.addHooks(this.canvas);
    this.registerCommands();
    installThumbs(this);
    installClaude(this);
    installThemes(this);
    installPublish(this);
    installPresent(this);
    installAnimations(this);
    installMotion(this);
    installBuild(this);
    setObjectEditHandler({
      run: (cmd) => this.dispatch({ type: `edit.${cmd}` }),
      textFieldFocused: () => this.textFieldFocused(),
      focusedElsewhere: () => this.otherWindowFocused() !== null,
    });
  }

  private registerCommands(): void {
    const c = this.commands, talk = this.talk, canvas = this.canvas, editing = this.editing;
    c.on('talk.openDialog', () => talk.openDialog())
      .on('talk.newDialog', () => talk.newDialog())
      .on('talk.open', (m) => talk.open(m.path))
      .on('talk.close', () => talk.close())
      .on('talk.reveal', () => talk.reveal())
      .on('talk.convertToPackage', () => talk.convertToPackage())
      .on('talk.dismissPackageOffer', () => talk.dismissPackageOffer())
      .on('status.clearError', () => this.store.set('error', null))
      .on('canvas.attach', (m) => this.attachCanvas(m.webContentsId))
      .on('film.next', () => canvas.next())
      .on('film.prev', () => canvas.prev())
      .on('film.through', () => canvas.through())
      .on('film.seek', (m) => canvas.seek(m.t))
      .on('film.scrub', (m) => canvas.scrub(m.t))
      .on('hold.select', (m) => canvas.selectHold(m.index))
      .on('canvas.key', (m) => canvas.key(m.name, m.shift))
      .on('canvas.format', (m) => editing.format(m.format))
      .on('canvas.selectObject', (m) => editing.selectObject(m.id))
      .on('canvas.selectMany', (m) => editing.selectMany(m.ids))
      .on('edit.apply', async (m) => { await editing.apply(m.op); })
      // Ctrl+Z in another app window (Themes, Settings, the presenter) undoes typing there; only
      // the talk window undoes the talk's edits.
      .on('edit.undo', () => (this.undoElsewhere(false) ? undefined : editing.undo()))
      .on('edit.redo', () => (this.undoElsewhere(true) ? undefined : editing.redo()))
      .on('ui.textFocus', (m) => editing.setTextFieldFocused(m.focused));
  }

  start(initialTalk: string | undefined): void {
    this.window = createTalkWindow(this.opts.paths, !this.opts.selfTest);
    this.track('talk', this.window);
    this.forwardKeys(this.window.webContents);
    // The talk window is the app (as on the Mac, where closing it quits): closing it closes the
    // feature windows too, so nothing is left without a way back.
    this.window.on('closed', () => {
      this.window = undefined;
      for (const w of this.views.values()) if (!w.isDestroyed()) w.close();
      this.onTalkWindowClosed?.();
    });
    this.disposers.push(
      registerIpc({ store: this.store, handle: (c) => this.dispatch(c), trusted: (wc) => this.trusted(wc), log: this.opts.log }),
      broadcastState(this.store, () => [...this.views.values()].filter((w) => !w.isDestroyed()).map((w) => w.webContents)),
      () => this.films.dispose(),
    );
    this.store.subscribe((s) => this.updateTitle(s));
    if (this.opts.env['SAGE_LOG'] === 'debug') {
      const wc = this.window.webContents;
      wc.on('console-message', (e) => this.debug(`renderer ${e.level}: ${e.message}`));
      wc.on('did-attach-webview', (_e, w) => this.debug(`webview attached: ${w.id}`));
      wc.on('render-process-gone', (_e, d) => this.debug(`renderer gone: ${d.reason}`));
    }
    if (this.opts.env['SAGE_LOG'] === 'debug') this.logState();
    buildMenu(this);
    if (initialTalk) void this.openPath(initialTalk);
    if (this.opts.selfTest) {
      const out = this.opts.selfTest;
      void runSelfTest(this, out).then((failures) => this.onSelfTestDone?.(failures));
    }
  }

  /** Set by index.ts: the talk window closed (the app quits). */
  onTalkWindowClosed: (() => void) | undefined;

  /** Set by index.ts: quits with the self-test's outcome. */
  onSelfTestDone: ((failures: number) => void) | undefined;

  dispatch(cmd: Command): Promise<void> {
    return this.commands.dispatch(cmd);
  }

  /** Only the app's own windows may send commands (never a film or a preview). */
  trusted(wc: WebContents): boolean {
    for (const w of this.views.values()) if (!w.isDestroyed() && w.webContents === wc) return true;
    return false;
  }

  private track(view: AppView, w: BrowserWindow): void {
    this.views.set(view, w);
    w.on('closed', () => { if (this.views.get(view) === w) this.views.delete(view); });
  }

  /** Opens (or focuses) a feature window; the self-test keeps them hidden. */
  openView(o: AppWindowOptions): BrowserWindow {
    const open = this.views.get(o.view);
    if (open && !open.isDestroyed()) { if (!this.opts.selfTest) open.show(); open.focus(); return open; }
    const w = createAppWindow(this.opts.paths, { ...o, show: (o.show ?? true) && !this.opts.selfTest });
    this.track(o.view, w);
    return w;
  }

  /**
   * Sees each key pressed in the talk window or its canvas <webview>, before the page does (the
   * canvas keeps its keys to itself); a watcher returning true swallows the key.
   */
  watchKeys(watcher: KeyWatcher): void { this.keyWatchers.push(watcher); }

  private forwardKeys(wc: WebContents): void {
    if (this.watchedContents.has(wc)) return;
    this.watchedContents.add(wc);
    wc.on('before-input-event', (e, input) => {
      if (this.keyWatchers.some((w) => w(input))) e.preventDefault();
    });
  }

  /** True when running the self-test (windows stay hidden; nothing persists). */
  get selfTesting(): boolean { return !!this.opts.selfTest; }

  /** The canvas <webview> of the talk window, and nothing else, may become the canvas film. */
  private attachCanvas(id: number): void {
    const wc = webContents.fromId(id);
    if (!wc || wc.getType() !== 'webview' || !this.window || wc.hostWebContents !== this.window.webContents) {
      throw new Error('refused: not the talk window\'s canvas');
    }
    this.forwardKeys(wc);
    this.canvas.attach(wc);
  }

  /**
   * Asks the talk window whether one of its text fields has the focus. Asked at undo time rather
   * than tracked from focus events: a field removed while focused (a closing sheet) sends none.
   */
  private async textFieldFocused(): Promise<boolean> {
    const wc = this.window && !this.window.isDestroyed() ? this.window.webContents : undefined;
    if (!wc) return false;
    try {
      return (await wc.executeJavaScript(`(() => { const a = document.activeElement;
        return !!a && a.isConnected && a.matches('input, textarea, select, [contenteditable=""], [contenteditable="true"]'); })()`)) === true;
    } catch {
      return false;
    }
  }

  /** Runs native undo in the focused app window when it is not the talk window; true if it did. */
  private undoElsewhere(redo: boolean): boolean {
    const focused = this.otherWindowFocused();
    if (!focused) return false;
    if (redo) focused.webContents.redo(); else focused.webContents.undo();
    return true;
  }

  /** The focused app window (Themes, Settings, the presenter) when it is not the talk window. */
  private otherWindowFocused(): BrowserWindow | null {
    const focused = BrowserWindow.getFocusedWindow();
    return focused && focused !== this.window && focused.isVisible() && [...this.views.values()].includes(focused) ? focused : null;
  }

  private async nativeUndo(target: 'window' | 'canvas', redo: boolean): Promise<void> {
    const wc = target === 'window' ? this.window?.webContents : (this.canvas.filmHost?.contents as WebContents | undefined);
    if (!wc || wc.isDestroyed()) return;
    // Editing commands act on the focused frame: the caret's text in the canvas needs its focus,
    // which the <webview> element in the talk window gives it.
    if (target === 'canvas' && !wc.isFocused()) {
      await this.window?.webContents.executeJavaScript("document.querySelector('webview.canvas-film')?.focus(); true").catch(() => false);
    }
    if (redo) wc.redo(); else wc.undo();
  }

  focus(): void {
    if (!this.window || this.window.isDestroyed()) return;
    if (this.window.isMinimized()) this.window.restore();
    this.window.focus();
  }

  openPath(path: string): Promise<void> {
    return this.talk.open(path);
  }

  private updateTitle(s: AppState): void {
    const t = s.document.talk;
    if (!this.window || this.window.isDestroyed()) return;
    this.window.setTitle(t ? `${t.name} - SAGE Talk` : 'SAGE Talk');
  }

  private logState(): void {
    let last = '';
    this.store.subscribe((s) => {
      const line = `state: talk=${s.document.talk?.root ?? '-'} holds=${s.document.holds.length} t=${s.playback.t.toFixed(2)}`
        + ` sel=${s.editing.selection?.id ?? '-'} undo=${s.editing.undoTitle} status=${s.status ?? '-'} error=${s.error ?? '-'}`;
      if (line !== last) this.opts.log((last = line));
    });
  }

  async shutdown(): Promise<void> {
    for (const d of this.disposers.splice(0)) d();
    this.thumbnails?.dispose();
    await this.sidecar.shutdown();
  }
}
