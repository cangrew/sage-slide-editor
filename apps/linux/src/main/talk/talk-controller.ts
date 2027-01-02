// The open talk (port of the opening and sidecar-event parts of TalkWindowModel.swift).
// Beat-format talks open through the sidecar (talk.open builds them); legacy decks load
// directly, read-only, without one. Every open bumps a generation so a slow open that finishes
// after a newer one is dropped. Feature controllers hook in through `TalkHooks`.
import { existsSync } from 'node:fs';
import { holdFromWire, openTalkFolder, talkDisplayName, talkName, type TalkFolder } from '@sage/app-core/talk-folder';
import { TalkPackage } from '@sage/app-core/talk-package';
import { NewTalk } from '@sage/app-core/new-talk';
import type { KeyValueStore } from '@sage/app-core/platform';
import type { LocatorInput } from '@sage/app-core/sidecar-locator';
import type { SupervisorEvent } from '@sage/app-core/sidecar-supervisor';
import type { BuiltParams, ChangedParams, Diagnostic, OpenResult } from '@sage/app-core/sidecar-protocol';
import { emptyDocument, type AppState, type TalkView } from '../../shared/state.ts';
import type { Store } from '../state/store.ts';
import { SettingKey } from '../platform/settings.ts';
import type { SidecarHost } from '../sidecar/sidecar-host.ts';

/** Dialogs and desktop actions, injected so tests run without Electron. */
export interface Desktop {
  chooseTalk(): Promise<string | undefined>;
  chooseNewTalk(): Promise<string | undefined>;
  confirm(message: string, detail: string, okLabel: string): Promise<boolean>;
  reveal(path: string): void;
}

/** What other features do when a talk opens, rebuilds or changes. All optional. */
export interface TalkHooks {
  /** A talk is open (or reopened after a restart) with its film; root is canonical. */
  opened?(talk: TalkFolder, film: OpenedFilm): void;
  /** The talk closed (another open, or File > Close). */
  closed?(): void;
  /** A successful rebuild (not the open's own build). */
  rebuilt?(built: BuiltParams): void;
  /** A rebuild that failed; the source on disk still changed. */
  buildFailed?(built: BuiltParams): void;
  /** Files changed by Claude or outside the app. */
  changedExternally?(change: ChangedParams): void;
  /** The sidecar restarted: reload what was showing. */
  restarted?(): void;
  /** Sidecar notifications the talk does not handle (claude.*, talk.exportProgress, ...). */
  notification?(method: string, params: unknown): void;
}

export interface OpenedFilm {
  /** Absolute path of build/index.html (or index.html for a legacy deck). */
  path: string;
  /** The folder the film may read from. */
  root: string;
  readOnly: boolean;
}

export interface TalkControllerOptions {
  store: Store<AppState>;
  settings: KeyValueStore;
  sidecar: SidecarHost;
  desktop: Desktop;
  locator: LocatorInput;
  hooks?: TalkHooks[];
}

/** "Build failed: <first error> [file] (+N more)" (Swift TalkWindowModel.describe). */
export function describeDiagnostics(d: readonly Diagnostic[]): string {
  const errors = d.filter((x) => x.severity === 'error');
  const first = errors[0] ?? d[0];
  if (!first) return 'The build failed.';
  const more = errors.length > 1 ? ` (+${errors.length - 1} more)` : '';
  return `Build failed: ${first.message}${first.file ? ` [${first.file}]` : ''}${more}`;
}

export function talkView(t: TalkFolder): TalkView {
  return { root: t.root, name: talkName(t), displayName: talkDisplayName(t), kind: t.kind, isPackage: TalkPackage.isPackage(t.root) };
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const MAX_STATUS_PATHS = 3;

export class TalkController {
  private folder: TalkFolder | undefined;
  private generation = 0;
  private readonly hooks: TalkHooks[];

  constructor(private readonly opts: TalkControllerOptions) {
    this.hooks = [...(opts.hooks ?? [])];
    opts.sidecar.subscribe((e) => this.handle(e));
  }

  get talk(): TalkFolder | undefined { return this.folder; }

  addHooks(h: TalkHooks): void { this.hooks.push(h); }

  // --- opening -------------------------------------------------------------------------

  async openDialog(): Promise<void> {
    const path = await this.opts.desktop.chooseTalk();
    if (path) await this.open(path);
  }

  async newDialog(): Promise<void> {
    const starter = NewTalk.starter(this.opts.locator);
    if (!starter) { this.fail('The starter talk was not found (it ships with the academic-talk-film skill).'); return; }
    const picked = await this.opts.desktop.chooseNewTalk();
    if (!picked) return;
    const path = TalkPackage.packagePath(picked);
    try {
      NewTalk.create(path, starter);
    } catch (e) {
      this.fail(message(e));
      return;
    }
    await this.open(path);
  }

  async open(path: string): Promise<void> {
    const gen = ++this.generation;
    let folder: TalkFolder;
    try { folder = openTalkFolder(path); } catch (e) { this.fail(message(e)); return; }
    if (this.folder) this.emit((h) => h.closed?.());
    this.folder = folder;
    const { store } = this.opts;
    store.update((s) => ({
      ...s,
      document: { ...emptyDocument, talk: talkView(folder), generation: gen, offerPackage: this.offersPackage(folder) },
      playback: { t: 0, playing: false, selectedHold: null },
      status: null,
      error: null,
    }));
    if (folder.kind === 'legacy') {
      void this.opts.sidecar.current?.client.close().catch(() => {});
      store.set('status', 'Legacy deck, read-only');
      this.emit((h) => h.opened?.(folder, { path: `${folder.root}/index.html`, root: folder.root, readOnly: true }));
      return;
    }
    await this.openThroughSidecar(folder, gen);
  }

  private async openThroughSidecar(folder: TalkFolder, gen: number): Promise<void> {
    const { store } = this.opts;
    let r: OpenResult;
    try {
      const sup = await this.opts.sidecar.ensure();
      this.syncSidecar();
      r = await sup.open(folder.root);
    } catch (e) {
      if (gen === this.generation) this.fail(message(e));
      return;
    }
    if (gen !== this.generation) return;
    const canonical: TalkFolder = { root: r.root, kind: folder.kind };
    this.folder = canonical;
    store.update((s) => ({
      ...s,
      document: {
        ...s.document,
        talk: { ...talkView(canonical), name: talkName(folder), displayName: talkDisplayName(folder) },
        holds: (r.holds ?? []).map(holdFromWire),
        diagnostics: r.build?.diagnostics ?? [],
      },
      status: r.build ? (r.build.ok ? `Built in ${Math.round(r.build.ms)} ms` : 'Build failed') : s.status,
      error: r.build && !r.build.ok ? describeDiagnostics(r.build.diagnostics) : null,
    }));
    this.emit((h) => h.opened?.(canonical, { path: `${r.root}/build/index.html`, root: r.root, readOnly: false }));
  }

  async close(): Promise<void> {
    this.generation++;
    if (!this.folder) return;
    this.folder = undefined;
    this.emit((h) => h.closed?.());
    await this.opts.sidecar.current?.client.close().catch(() => {});
    this.opts.store.update((s) => ({ ...s, document: { ...emptyDocument, generation: this.generation }, status: null, error: null }));
  }

  reveal(): void {
    if (this.folder) this.opts.desktop.reveal(this.folder.root);
  }

  // --- .talk packages ------------------------------------------------------------------

  private offersPackage(t: TalkFolder): boolean {
    if (!TalkPackage.canConvert(t)) return false;
    const dismissed = this.opts.settings.get(SettingKey.packageOfferDismissed);
    return !(Array.isArray(dismissed) && dismissed.includes(t.root));
  }

  dismissPackageOffer(): void {
    const t = this.folder;
    if (!t) return;
    const prev = this.opts.settings.get(SettingKey.packageOfferDismissed);
    const list = Array.isArray(prev) ? prev.filter((x): x is string => typeof x === 'string') : [];
    if (!list.includes(t.root)) this.opts.settings.set(SettingKey.packageOfferDismissed, [...list, t.root]);
    this.opts.store.patch('document', { offerPackage: false });
  }

  async convertToPackage(): Promise<void> {
    const t = this.folder;
    if (!t || !TalkPackage.canConvert(t)) return;
    const target = TalkPackage.target(t.root);
    if (existsSync(target)) { this.fail(`Cannot convert: ${target} already exists.`); return; }
    const git = TalkPackage.gitRepository(t.root);
    const detail = `The folder is renamed to ${target.split('/').pop()}. It stays a normal folder.`
      + (git ? ` It is inside the git repository ${git}, where the rename shows up as a move of every file.` : '');
    if (!(await this.opts.desktop.confirm('Convert this talk to a .talk package?', detail, 'Convert'))) return;
    await this.close();
    let moved: string;
    try {
      moved = TalkPackage.convert(t.root);
    } catch (e) {
      // Reopen what was open, then show why (opening clears the banner).
      await this.open(t.root);
      this.fail(`Cannot convert: ${message(e)}`);
      return;
    }
    await this.open(moved);
  }

  // --- sidecar events ------------------------------------------------------------------

  private handle(e: SupervisorEvent): void {
    const { store } = this.opts;
    switch (e.type) {
      case 'notification':
        if (e.method === 'talk.built') this.built(e.params as unknown as BuiltParams);
        else if (e.method === 'talk.changed') this.changed(e.params as unknown as ChangedParams);
        else this.emit((h) => h.notification?.(e.method, e.params));
        return;
      case 'crashed':
        store.set('status', e.willRestart ? 'The sidecar stopped; restarting it…' : 'The sidecar stopped.');
        this.syncSidecar();
        return;
      case 'restarted':
        store.set('status', 'The sidecar was restarted');
        this.syncSidecar();
        this.emit((h) => h.restarted?.());
        return;
      case 'failed':
        store.set('error', `${e.message} Reopen the talk to try again.`);
        this.syncSidecar();
        return;
    }
  }

  private built(b: BuiltParams): void {
    if (!b || b.trigger === 'open' || !this.folder) return;
    const { store } = this.opts;
    if (!b.ok) {
      store.update((s) => ({ ...s, document: { ...s.document, diagnostics: b.diagnostics }, status: 'Build failed', error: describeDiagnostics(b.diagnostics) }));
      this.emit((h) => h.buildFailed?.(b));
      return;
    }
    store.update((s) => ({
      ...s,
      document: { ...s.document, diagnostics: b.diagnostics, ...(b.holds ? { holds: b.holds.map(holdFromWire) } : {}) },
      status: `Rebuilt in ${Math.round(b.ms)} ms`,
      error: null,
    }));
    this.emit((h) => h.rebuilt?.(b));
  }

  private changed(c: ChangedParams): void {
    if (!c || c.source === 'app') return;
    const head = c.source === 'claude' ? 'Claude changed: ' : 'Changed: ';
    this.opts.store.set('status', head + c.paths.slice(0, MAX_STATUS_PATHS).join(', '));
    this.emit((h) => h.changedExternally?.(c));
  }

  private syncSidecar(): void {
    this.opts.store.patch('sidecar', { mode: this.opts.sidecar.mode, running: this.opts.sidecar.running });
  }

  private fail(text: string): void {
    this.opts.store.set('error', text);
  }

  private emit(fn: (h: TalkHooks) => void): void {
    for (const h of this.hooks) {
      try { fn(h); } catch (e) { this.fail(message(e)); }
    }
  }
}
