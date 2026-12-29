// Publish and export on the app (TalkWindowModel+Publish.swift): the PublishModel follows the
// open talk, talk.exportProgress feeds the export sheet, and the Save dialogs, Show in File
// Manager and Open in Browser act on the results. The model's state is mirrored into
// AppState['publish'] on every change.
import { basename, extname } from 'node:path';
import { PublishModel, SiteSettings, talkSlug } from '@sage/app-core/publish-model';
import { exportProgressSchema, Notification, sidecarPublishService, type ExportKind, type PublishService, type Site } from '@sage/app-core/publish-protocol';
import { TalkPackage } from '@sage/app-core/talk-package';
import type { KeyValueStore } from '@sage/app-core/platform';
import type { TalkFolder } from '@sage/app-core/talk-folder';
import type { AppState } from '../../shared/state.ts';
import type { PublishState } from '../../shared/state/publish.ts';
import type { Store } from '../state/store.ts';
import type { OpenedFilm, TalkHooks } from '../talk/talk-controller.ts';
import type { PublishDesktop } from './desktop.ts';
import { exportView, sheetView, exportSuggestedName } from './publish-view.ts';
import { exportDirectory, rememberExportDirectory, talkTitle, withExtension, type SaveRequest } from './save-location.ts';

export interface PublishControllerOptions {
  store: Store<AppState>;
  settings: KeyValueStore;
  home: string;
  desktop: PublishDesktop;
  /** The publish service of the running sidecar (undefined when none runs). */
  service: () => PublishService | undefined;
}

/** The sidecar client as a PublishService. */
export const clientService = (client: Parameters<typeof sidecarPublishService>[0] | undefined): PublishService | undefined =>
  (client ? sidecarPublishService(client) : undefined);

export class PublishController implements TalkHooks {
  readonly model: PublishModel;
  private talk: TalkFolder | undefined;

  constructor(private readonly opts: PublishControllerOptions) {
    this.model = new PublishModel({ settings: new SiteSettings(opts.settings) });
    this.model.subscribe(() => this.sync());
    this.sync();
  }

  get canPublish(): boolean { return this.talk?.kind === 'beatFormat' && this.model.service !== undefined; }

  // --- talk hooks ----------------------------------------------------------------------

  /** A talk opened: the sheet starts over with the folder's name as the slug. */
  opened(talk: TalkFolder, film: OpenedFilm): void {
    this.talk = talk;
    this.model.service = film.readOnly ? undefined : this.opts.service();
    this.model.reset(talk.root, talkTitle(talk.root));
    this.patch({ showingPublish: false, showingExport: false });
  }

  closed(): void {
    this.talk = undefined;
    this.model.service = undefined;
    this.model.reset(undefined);
    this.patch({ showingPublish: false, showingExport: false });
  }

  restarted(): void {
    if (this.talk?.kind === 'beatFormat') this.model.service = this.opts.service();
    this.sync();
  }

  notification(method: string, params: unknown): void {
    if (method !== Notification.exportProgress) return;
    const p = exportProgressSchema.safeParse(params);
    if (p.success) this.model.applyProgress(p.data);
  }

  // --- the Publish sheet ---------------------------------------------------------------

  showPublish(): void { if (this.canPublish) this.patch({ showingPublish: true }); }
  hidePublish(): void { this.patch({ showingPublish: false }); }
  hideExport(): void { this.patch({ showingExport: false }); }

  async publish(): Promise<void> { await this.model.publish(); }

  async saveCopy(): Promise<void> {
    const r = this.model.state.result;
    if (!r) return;
    const dest = await this.chooseSaveLocation({ title: 'Save a Copy of the Web Page', name: basename(r.path), type: 'html' });
    if (dest) await this.model.saveCopy(dest);
  }

  /** The saved copy when there is one, else the page in build/public. */
  get publishedFile(): string | undefined { return this.model.state.savedCopy ?? this.model.state.result?.path; }

  reveal(): void { const p = this.publishedFile; if (p) this.opts.desktop.reveal(p); }

  async openInBrowser(): Promise<void> { const p = this.publishedFile; if (p) await this.opts.desktop.openInBrowser(p); }

  async stage(site: Site): Promise<void> { await this.model.stageOnSite(site); }
  async commit(site: Site): Promise<void> { await this.model.commit(site); }

  // --- File > Export -------------------------------------------------------------------

  /** Asks where to save (a .pdf, or a new folder of PNGs), then renders and copies it there. */
  async startExport(kind: ExportKind): Promise<void> {
    if (!this.canPublish || this.model.exporting || !this.talk) return;
    const name = TalkPackage.name(this.talk.root);
    const dest = await this.chooseSaveLocation({
      title: kind === 'pdf' ? 'Export PDF of Holds' : 'Export PNGs of Holds',
      name: exportSuggestedName(kind, name),
      type: kind === 'pdf' ? 'pdf' : 'folder',
      ...(kind === 'pdf' ? {} : { message: 'The PNGs go into a new folder with this name.' }),
    });
    if (!dest) return;
    this.patch({ showingExport: true });
    await this.model.runExport(kind, { saveTo: dest });
  }

  /** File > Export > Web Page (HTML): the public page, saved where the user chooses. */
  async exportWebPage(): Promise<void> {
    if (!this.canPublish || this.model.state.phase.kind === 'running' || !this.talk) return;
    const slug = this.model.state.slug;
    const base = slug === '' ? TalkPackage.name(this.talk.root) : slug;
    const dest = await this.chooseSaveLocation({
      title: 'Export Web Page', name: `${base}.html`, type: 'html',
      message: 'One self-contained HTML file: private chapters, backups and speaker notes are removed.',
    });
    if (!dest) return;
    const stem = talkSlug(basename(dest, extname(dest)));
    if (stem !== '') this.model.setSlug(stem);
    this.patch({ showingPublish: true });
    await this.model.publish(dest);
  }

  /** A Save dialog starting in the remembered folder; remembers the chosen one. */
  private async chooseSaveLocation(request: SaveRequest): Promise<string | undefined> {
    const picked = await this.opts.desktop.save(request, exportDirectory(this.opts.settings, this.opts.home));
    if (!picked) return undefined;
    const dest = withExtension(picked, request.type);
    rememberExportDirectory(this.opts.settings, dest);
    return dest;
  }

  /** What Show in File Manager and Open act on in the export sheet. */
  get exportShown(): string | undefined { return exportView(this.model.state.export)?.shown ?? undefined; }

  // --- state ---------------------------------------------------------------------------

  /** Settings changed a repository: the sheet's site boxes follow. */
  sync(): void {
    const m = this.model;
    const settings = m.settings;
    this.patch({
      canPublish: this.canPublish,
      exporting: m.exporting,
      sheet: sheetView(m),
      export: exportView(m.state.export),
      repos: { personal: settings.repo('personal') ?? '', lab: settings.repo('lab') ?? '' },
    });
  }

  private patch(part: Partial<PublishState>): void {
    this.opts.store.patch('publish', part);
  }
}
