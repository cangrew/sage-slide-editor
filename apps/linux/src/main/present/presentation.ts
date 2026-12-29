// Present and Rehearse (PresentationController in Presentation.swift). The film plays in its own
// frameless audience window; the presenter window (notes, next hold, clocks, the current frame
// mirrored) goes on another display, or behind the film when both share one (CmdOrCtrl+Alt+`
// switches between them). Which display each goes on is the user's choice (remembered; Automatic
// puts the film on a second display) and is re-applied when a display comes, goes or changes.
//
// State flows through the main process only: the audience film's talk-sync ({t, playing})
// arrives through its FilmHost, updates the PresenterState, and is relayed to the mirror with
// render(t). Keys in either window are read from before-input-event.
import { screen, webContents, type BrowserWindow, type Event as ElectronEvent, type Input, type WebContents } from 'electron';
import { placementShared, placeWindows, swapped, type Display, type DisplayChoice, type Placement } from '@sage/app-core/display-assignment';
import { PresenterState, type PresenterEffect, type PresenterKey, type PresenterMode } from '@sage/app-core/presenter';
import type { Hold } from '@sage/app-core/talk-folder';
import type { App } from '../app.ts';
import { FilmHost } from '../films/film-host.ts';
import { recallChoice, rememberChoice } from './choices.ts';
import { FALLBACK_FRAMES, presentFrames, toDisplays, type DisplayRole, type Frames, type ScreenInfo } from './displays.ts';
import { presentingKey } from './keys.ts';
import { presentView } from './present-view.ts';
import { applyPlacement, bringToFront, createAudienceWindow, showPresenting } from './windows.ts';

interface Session {
  readonly audienceWin: BrowserWindow;
  readonly audience: FilmHost;
  readonly presenterWin: BrowserWindow;
  readonly mirrorURL: string;
  mirror: FilmHost | undefined;
  front: 'audience' | 'presenter';
  readonly detach: (() => void)[];
}

export class PresentationController {
  private presenter = new PresenterState([], 0);
  private unsubscribe: () => void = () => {};
  private session: Session | undefined;
  private screens: ScreenInfo[] = [];
  private displays: Display[] = [];
  private choices: Record<DisplayRole, DisplayChoice | undefined>;

  constructor(private readonly app: App) {
    this.choices = { audience: recallChoice(app.settings, 'audience'), presenter: recallChoice(app.settings, 'presenter') };
    this.refreshDisplays();
    const changed = () => { this.refreshDisplays(); this.relayout(); this.publish(); };
    screen.on('display-added', changed);
    screen.on('display-removed', changed);
    screen.on('display-metrics-changed', changed);
    this.publish();
  }

  get isPresenting(): boolean { return this.presenter.isRunning; }
  get state(): PresenterState { return this.presenter; }
  get audienceFilm(): FilmHost | undefined { return this.session?.audience; }
  get mirrorFilm(): FilmHost | undefined { return this.session?.mirror; }
  get audienceWindow(): BrowserWindow | undefined { return this.session?.audienceWin; }
  get presenterWindow(): BrowserWindow | undefined { return this.session?.presenterWin; }
  get connectedDisplays(): readonly Display[] { return this.displays; }

  /** Where the windows go now (indices into the displays). */
  get placement(): Placement | undefined {
    return placeWindows(this.displays, this.choices.audience, this.choices.presenter);
  }

  // --- displays ----------------------------------------------------------------------

  private refreshDisplays(): void {
    const all = screen.getAllDisplays();
    this.screens = all.map((d) => ({ id: d.id, label: d.label, bounds: d.bounds, workArea: d.workArea }));
    this.displays = toDisplays(this.screens, screen.getPrimaryDisplay().id);
  }

  chooseDisplay(role: DisplayRole, choice: DisplayChoice | null): void {
    this.choices = { ...this.choices, [role]: choice ?? undefined };
    rememberChoice(this.app.settings, role, choice ?? undefined);
    this.relayout();
    this.publish();
  }

  /** Swaps the two displays (explicit choices from then on). */
  swapDisplays(): void {
    const p = this.placement;
    if (!p || placementShared(p)) return;
    const s = swapped(this.displays, p);
    this.choices = { audience: s.audience, presenter: s.presenter };
    rememberChoice(this.app.settings, 'audience', s.audience);
    rememberChoice(this.app.settings, 'presenter', s.presenter);
    this.relayout();
    this.publish();
  }

  /** The window frames now. The self-test keeps both windows hidden where they were made. */
  private frames(): Frames {
    return this.app.selfTesting ? FALLBACK_FRAMES : presentFrames(this.screens, this.placement);
  }

  /** Moves the open windows to the current placement (a choice changed, a display came or went). */
  private relayout(): void {
    const s = this.session;
    if (!s || this.app.selfTesting || !this.isPresenting) return;
    const f = this.frames();
    applyPlacement(s.audienceWin, s.presenterWin, f);
    showPresenting(s.audienceWin, s.presenterWin);
    s.front = 'audience';
  }

  /** Both windows on one display (or no display information). */
  get sharing(): boolean {
    const p = this.placement;
    return !p || placementShared(p);
  }

  /** When both share a display: the other window comes to the front. */
  toggleFront(): void {
    const s = this.session;
    if (!s || !this.isPresenting || !this.sharing) return;
    s.front = s.front === 'audience' ? 'presenter' : 'audience';
    bringToFront(s.front === 'audience' ? s.audienceWin : s.presenterWin);
  }

  // --- starting and ending -----------------------------------------------------------

  /** Play > Present / Rehearse, from the canvas's current time. */
  async start(mode: PresenterMode): Promise<void> {
    const { app } = this;
    const doc = app.store.state.document;
    const at = app.store.state.playback.t;
    const url = app.canvas.url(at, true);
    if (!url || doc.holds.length === 0) return;
    if (this.isPresenting) this.end();

    this.setPresenter(new PresenterState(doc.holds, doc.duration));
    app.canvas.pause();
    app.canvas.suspended = true;
    this.refreshDisplays();
    const frames = this.frames();
    const title = doc.talk?.name ?? 'Talk';

    const audienceWin = createAudienceWindow(app.opts.paths, frames.audience, `${title} (Audience)`);
    const audience = new FilmHost(audienceWin.webContents, 'audience');
    audience.events.state = (t, playing) => this.relay(t, playing);
    audience.events.loadError = (m) => app.store.set('error', m);
    app.films.add(audience);

    const presenterWin = app.openView({
      view: 'presenter', title: `${title} (Presenter)`, show: false, minWidth: 640, minHeight: 400,
      width: frames.presenter.width, height: frames.presenter.height, extra: { x: frames.presenter.x, y: frames.presenter.y, backgroundColor: '#121212' },
    });
    // The clocks and the mirror keep drawing when the window is behind the film (or hidden).
    presenterWin.webContents.setBackgroundThrottling(false);
    const session: Session = { audienceWin, audience, presenterWin, mirrorURL: url, mirror: undefined, front: 'audience', detach: [] };
    this.session = session;
    this.watchKeys(session, audienceWin.webContents);
    this.watchKeys(session, presenterWin.webContents);
    const closed = () => { if (this.session === session && this.isPresenting) this.end(); };
    presenterWin.on('closed', closed);
    audienceWin.on('closed', closed);
    session.detach.push(() => { presenterWin.removeListener('closed', closed); audienceWin.removeListener('closed', closed); });
    if (!app.selfTesting) {
      presenterWin.once('ready-to-show', () => {
        if (this.session !== session) return;
        applyPlacement(audienceWin, presenterWin, this.frames());
        showPresenting(audienceWin, presenterWin);
      });
    }
    audience.load(url);
    app.thumbnails?.requestAll();

    const effects = this.presenter.start(mode, at, Date.now());
    this.publish();
    try {
      await app.editing.suspend();
    } catch (e) {
      app.store.set('status', `Could not save the text being edited before presenting: ${e instanceof Error ? e.message : String(e)}`);
    }
    await audience.waitUntilReady();
    if (this.session === session) this.apply(effects);
  }

  /** Ends presenting (Esc, the menu item, or a closed window). */
  end(): void {
    const fx = this.presenter.end(Date.now());
    this.apply(fx.length ? fx : [{ kind: 'close' }]);
  }

  /** A presenting key, from either window or the self-test. True when it was ours. */
  press(key: PresenterKey): boolean {
    const fx = this.presenter.press(key, Date.now());
    if (!fx) return false;
    this.apply(fx);
    return true;
  }

  /** The presenter window's NOW <webview>, and nothing else, may become the mirror film. */
  attachMirror(id: number): void {
    const s = this.session;
    const wc = webContents.fromId(id);
    if (!s || !wc || wc.getType() !== 'webview' || s.presenterWin.isDestroyed() || wc.hostWebContents !== s.presenterWin.webContents) {
      throw new Error('refused: not the presenter window\'s mirror');
    }
    if (s.mirror?.contents.id === wc.id) return;
    if (s.mirror) this.app.films.remove(s.mirror);
    const mirror = new FilmHost(wc, 'mirror');
    mirror.events.ready = () => { if (this.session === s) mirror.scrub(this.presenter.state.t, true); };
    s.mirror = mirror;
    this.app.films.add(mirror);
    this.watchKeys(s, wc);
    mirror.load(this.app.canvas.url(this.presenter.state.t, true) ?? s.mirrorURL);
  }

  // --- the talk ----------------------------------------------------------------------

  /** The canvas's film changed: a rebuild keeps the clock and position; no film ends presenting. */
  filmChanged(holds: readonly Hold[] | undefined): void {
    if (!this.isPresenting) return;
    if (!holds) { this.end(); return; }
    this.presenter.replaceHolds(holds, this.app.store.state.document.duration);
  }

  /** Another feature's state (the thumbnail store) may give the next hold its image. */
  refresh(): void { if (this.isPresenting) this.publish(); }

  // --- internals ---------------------------------------------------------------------

  private setPresenter(p: PresenterState): void {
    this.unsubscribe();
    this.presenter = p;
    this.unsubscribe = p.subscribe(() => this.publish());
  }

  private watchKeys(s: Session, wc: WebContents): void {
    const listener = (e: ElectronEvent, input: Input) => {
      if (this.session !== s || !this.isPresenting) return;
      const key = presentingKey(input);
      if (!key) return;
      if (key === 'toggleFront') {
        if (this.sharing) { e.preventDefault(); this.toggleFront(); }
        return;
      }
      if (this.press(key)) e.preventDefault();
    };
    wc.on('before-input-event', listener);
    s.detach.push(() => { if (!wc.isDestroyed()) wc.removeListener('before-input-event', listener); });
  }

  private relay(t: number, playing: boolean): void {
    this.presenter.update(t, playing);
    this.session?.mirror?.scrub(t, true);
  }

  private apply(effects: readonly PresenterEffect[]): void {
    const film = this.session?.audience;
    for (const e of effects) {
      switch (e.kind) {
        case 'seek': film?.seek(e.at); break;
        case 'next': film?.next(); break;
        case 'previous': film?.prev(); break;
        case 'playThrough': film?.through(); break;
        case 'close': this.close(); break;
      }
    }
  }

  private close(): void {
    const s = this.session;
    if (!s) return;
    const t = this.presenter.state.t;
    this.session = undefined;
    for (const d of s.detach.splice(0)) d();
    s.audience.pause();
    this.app.films.remove(s.audience);
    if (s.mirror) this.app.films.remove(s.mirror);
    if (!s.audienceWin.isDestroyed()) s.audienceWin.destroy();
    if (!s.presenterWin.isDestroyed()) s.presenterWin.close();
    this.app.canvas.suspended = false;
    this.app.editing.resume();
    this.app.canvas.seek(t);
    this.publish();
  }

  private publish(): void {
    const s = this.session;
    const next = presentView({
      presenter: this.presenter,
      mirrorURL: s?.mirrorURL ?? null,
      displays: this.displays,
      audienceChoice: this.choices.audience,
      presenterChoice: this.choices.presenter,
      placement: this.placement,
      thumbnail: (h) => this.app.thumbnails?.url(h),
    });
    this.app.store.set('present', next);
  }
}
