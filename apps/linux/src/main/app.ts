// Wires the controllers together: the store, settings, sidecar, the talk and (from later phases)
// the canvas, Claude, themes, publish and presenting controllers, the menu and the IPC.
import { join } from 'node:path';
import type { BrowserWindow, WebContents } from 'electron';
import type { KeyValueStore } from '@sage/app-core/platform';
import type { LocatorInput } from '@sage/app-core/sidecar-locator';
import type { Command } from '../shared/commands.ts';
import { initialState, type AppState } from '../shared/state.ts';
import { broadcastState, registerIpc } from './ipc.ts';
import { appDirs, type AppDirs } from './platform/app-dirs.ts';
import { electronDesktop } from './platform/desktop.ts';
import { settingsStore, SETTINGS_FILE } from './platform/settings.ts';
import { SidecarHost } from './sidecar/sidecar-host.ts';
import { Store } from './state/store.ts';
import { TalkController } from './talk/talk-controller.ts';
import type { FilmRoots } from './films/film-protocol.ts';
import { buildMenu } from './menu.ts';
import { createTalkWindow, type WindowPaths } from './window.ts';

export interface AppOptions {
  roots: FilmRoots;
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
  readonly settings: KeyValueStore;
  readonly dirs: AppDirs;
  readonly locator: LocatorInput;
  readonly sidecar: SidecarHost;
  readonly talk: TalkController;
  window: BrowserWindow | undefined;
  private readonly disposers: (() => void)[] = [];

  constructor(readonly opts: AppOptions) {
    this.settings = settingsStore(join(opts.userData, SETTINGS_FILE), !!opts.selfTest, (e) => opts.log(`settings: ${e.message}`));
    this.dirs = appDirs(opts.env, opts.home);
    this.locator = { environment: opts.env, resources: opts.resources, executable: opts.executable, home: opts.home };
    this.sidecar = new SidecarHost({ locator: this.locator, dirs: this.dirs, log: opts.log });
    this.talk = new TalkController({
      store: this.store, settings: this.settings, sidecar: this.sidecar, locator: this.locator,
      desktop: electronDesktop(() => this.window),
    });
  }

  start(initialTalk: string | undefined): void {
    this.window = createTalkWindow(this.opts.paths, !this.opts.selfTest);
    this.disposers.push(
      registerIpc({ store: this.store, handle: (c) => this.dispatch(c), trusted: (wc) => this.trusted(wc), log: this.opts.log }),
      broadcastState(this.store, () => (this.window && !this.window.isDestroyed() ? [this.window.webContents] : [])),
    );
    this.store.subscribe((s) => this.updateTitle(s));
    if (this.opts.env['SAGE_LOG'] === 'debug') {
      let last = '';
      this.store.subscribe((s) => {
        const line = `state: talk=${s.document.talk?.root ?? '-'} holds=${s.document.holds.length} status=${s.status ?? '-'} error=${s.error ?? '-'}`;
        if (line !== last) this.opts.log((last = line));
      });
    }
    buildMenu(this);
    if (initialTalk) void this.openPath(initialTalk);
  }

  trusted(wc: WebContents): boolean {
    return !!this.window && !this.window.isDestroyed() && wc === this.window.webContents;
  }

  focus(): void {
    if (!this.window || this.window.isDestroyed()) return;
    if (this.window.isMinimized()) this.window.restore();
    this.window.focus();
  }

  openPath(path: string): Promise<void> {
    return this.talk.open(path);
  }

  async dispatch(cmd: Command): Promise<void> {
    switch (cmd.type) {
      case 'talk.openDialog': return this.talk.openDialog();
      case 'talk.newDialog': return this.talk.newDialog();
      case 'talk.open': return this.talk.open(cmd.path);
      case 'talk.close': return this.talk.close();
      case 'talk.reveal': return this.talk.reveal();
      case 'talk.convertToPackage': return this.talk.convertToPackage();
      case 'talk.dismissPackageOffer': return this.talk.dismissPackageOffer();
      case 'status.clearError': this.store.set('error', null); return;
    }
  }

  private updateTitle(s: AppState): void {
    const t = s.document.talk;
    this.window?.setTitle(t ? `${t.name} - SAGE Talk` : 'SAGE Talk');
  }

  async shutdown(): Promise<void> {
    for (const d of this.disposers.splice(0)) d();
    await this.sidecar.shutdown();
  }
}
