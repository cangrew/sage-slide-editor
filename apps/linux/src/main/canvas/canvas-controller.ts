// The canvas film (the film half of TalkWindowModel.swift): which film it shows, its playback
// state, reloads after rebuilds, and the keys and transport buttons that drive it. The editing
// half (overlay messages, edits, undo) is EditingController, which it hands the film to.
import { HoldTimeline } from '@sage/app-core/transport';
import type { TalkFolder } from '@sage/app-core/talk-folder';
import type { BuiltParams } from '@sage/app-core/sidecar-protocol';
import type { AppState } from '../../shared/state.ts';
import type { CanvasKey } from '../../shared/commands/canvas.ts';
import type { Store } from '../state/store.ts';
import type { FilmRoots } from '../films/film-roots.ts';
import type { FilmContents } from '../films/film-host.ts';
import { FilmHost } from '../films/film-host.ts';
import { mergeHolds, type FilmInfo } from '../films/film-info.ts';
import type { FilmRouter } from '../films/film-router.ts';
import type { OpenedFilm, TalkHooks } from '../talk/talk-controller.ts';
import { CanvasBridge } from './canvas-bridge.ts';

/** What the canvas tells the editing side. */
export interface CanvasListener {
  /** The film (re)booted; the overlay should be (re)enabled. */
  booted(bridge: CanvasBridge): void;
  /** A message from the overlay. */
  canvasMessage(raw: Record<string, unknown>): void;
  /** The talk closed or another opened: forget everything. */
  reset(): void;
  /** Whether a rebuild from an edit the canvas already shows may skip the reload. */
  ownsRebuild(built: BuiltParams): boolean;
}

/** Other films (thumbnails, presenting) that follow the canvas's film. */
export interface FilmFollower {
  filmChanged(film: { url: (t: number, capture: boolean) => string; root: string; holds: AppState['document']['holds'] } | undefined): void;
}

export interface CanvasControllerOptions {
  store: Store<AppState>;
  roots: FilmRoots;
  router: FilmRouter;
  log: (text: string) => void;
}

export class CanvasController implements TalkHooks {
  private host: FilmHost | undefined;
  private bridge: CanvasBridge | undefined;
  private film: (OpenedFilm & { id: string }) | undefined;
  private listener: CanvasListener | undefined;
  private readonly followers: FilmFollower[] = [];
  /** The canvas is busy elsewhere (presenting): reports do not drive the app's playback state. */
  suspended = false;

  constructor(private readonly opts: CanvasControllerOptions) {}

  setListener(l: CanvasListener): void { this.listener = l; }
  addFollower(f: FilmFollower): void { this.followers.push(f); }

  get filmHost(): FilmHost | undefined { return this.host; }
  get overlay(): CanvasBridge | undefined { return this.bridge; }
  get root(): string | undefined { return this.film?.root; }
  get readOnly(): boolean { return this.film?.readOnly ?? true; }

  /** The renderer's <webview> is ready: it becomes the canvas film. */
  attach(contents: FilmContents): void {
    if (this.host?.contents.id === contents.id) return;
    if (this.host) this.opts.router.remove(this.host);
    const host = new FilmHost(contents, 'canvas');
    host.events.ready = (info) => this.booted(info);
    host.events.state = (t, playing) => this.moved(t, playing);
    host.events.canvas = (m) => this.listener?.canvasMessage(m);
    host.events.loadError = (m) => this.opts.store.set('error', m);
    this.opts.router.add(host);
    this.host = host;
    this.bridge = new CanvasBridge(host);
    this.opts.log(`canvas: attached web contents ${contents.id}`);
    if (this.film) this.load(this.opts.store.state.playback.t);
  }

  /** The URL of the canvas's film at `t` (capture hides the engine's own scrub bar). */
  url(t: number, capture = false): string | undefined {
    if (!this.film) return undefined;
    const file = this.film.path.slice(this.film.root.length + 1);
    return this.opts.roots.url(this.film.id, file, { t: String(t), ...(capture ? { capture: null } : {}) });
  }

  load(at?: number): void {
    const url = this.url(at ?? 0);
    if (!url || !this.host) return;
    this.opts.store.patch('document', { filmURL: url });
    this.opts.log(`canvas: load ${url}`);
    this.host.load(url);
  }

  /** Reloads the film after a rebuild and returns to the same time. */
  reload(): void {
    this.load(this.opts.store.state.playback.t);
  }

  // --- talk hooks --------------------------------------------------------------------

  opened(_talk: TalkFolder, film: OpenedFilm): void {
    this.listener?.reset();
    const id = this.opts.roots.add(film.root);
    this.film = { ...film, id };
    this.opts.store.patch('editing', { canEdit: !film.readOnly });
    this.load(0);
    this.notifyFollowers();
  }

  closed(): void {
    this.listener?.reset();
    if (this.film) this.opts.roots.remove(this.film.id);
    this.film = undefined;
    // Nothing is editable until the next talk's film opens (themes, fonts and edits check this).
    this.opts.store.patch('editing', { canEdit: false });
    this.bridge?.disable();
    if (this.host?.alive) void this.host.contents.loadURL('about:blank').catch(() => {});
    this.notifyFollowers();
  }

  rebuilt(built: BuiltParams): void {
    // The canvas's own edits are already on screen: no reload (no flash; selection and caret
    // stay). Anything else (inspector, undo, Claude, a terminal) reloads.
    if (!(built.trigger === 'edit' && this.listener?.ownsRebuild(built))) this.reload();
    this.notifyFollowers();
  }

  restarted(): void {
    this.reload();
  }

  // --- film events -------------------------------------------------------------------

  private booted(info: FilmInfo): void {
    const { store } = this.opts;
    this.opts.log(`canvas: film booted (${info.holds.length} holds, ${info.duration.toFixed(1)} s)`);
    const t = this.host?.t ?? 0;
    store.update((s) => {
      const holds = mergeHolds(info.holds, s.document.holds);
      return {
        ...s,
        document: { ...s.document, holds, chapters: info.chapters, duration: info.duration },
        playback: { ...s.playback, t, selectedHold: new HoldTimeline(holds, info.duration).current(t)?.index ?? null },
      };
    });
    this.notifyFollowers();
    if (this.bridge && !this.readOnly && !this.suspended) this.listener?.booted(this.bridge);
  }

  private moved(t: number, playing: boolean): void {
    if (this.suspended) return;
    this.opts.store.update((s) => {
      const sel = new HoldTimeline(s.document.holds, s.document.duration).current(t)?.index ?? null;
      if (s.playback.t === t && s.playback.playing === playing && s.playback.selectedHold === sel) return s;
      return { ...s, playback: { t, playing, selectedHold: sel } };
    });
  }

  // --- driving -----------------------------------------------------------------------

  selectHold(index: number): void {
    const h = this.opts.store.state.document.holds.find((x) => x.index === index);
    if (!h) return;
    this.opts.store.update((s) => ({
      ...s,
      playback: { ...s.playback, selectedHold: index },
      editing: h.beat ? { ...s.editing, changedBeats: s.editing.changedBeats.filter((b) => b !== h.beat) } : s.editing,
    }));
    this.host?.seek(h.at);
  }

  seek(t: number): void { this.host?.seek(t); }
  scrub(t: number): void { this.host?.scrub(t); }
  next(): void { this.host?.next(); }
  prev(): void { this.host?.prev(); }
  through(): void { this.host?.through(); }
  pause(): void { this.host?.pause(); }

  /**
   * The window's →, ← and Return (outside text fields): with an object selected the overlay
   * nudges it or edits its text, with the caret in text it moves it; otherwise the film moves.
   * Delete, Backspace and Escape go to the overlay only.
   */
  async key(name: CanvasKey, shift = false): Promise<void> {
    const s = this.opts.store.state;
    const editable = s.editing.canEdit && !s.playback.playing && !this.suspended;
    if (editable && this.bridge && (await this.bridge.key(name, shift))) return;
    if (name === 'ArrowRight') this.next();
    else if (name === 'ArrowLeft') this.prev();
    else if (name === 'Enter') this.through();
  }

  private notifyFollowers(): void {
    const film = this.film;
    const holds = this.opts.store.state.document.holds;
    const value = film ? { url: (t: number, capture: boolean) => this.url(t, capture) ?? '', root: film.root, holds } : undefined;
    for (const f of this.followers) f.filmChanged(value);
  }
}
