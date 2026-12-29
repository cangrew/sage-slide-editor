// The Publish sheet, the export progress, and the "Stage on website" step (PLAN 5.6), as a plain
// view model over a PublishService (the sidecar, or a fake in tests). Port of PublishModel.swift.
// Staging writes into the site repo's working tree only; a commit happens only when the user
// clicks Commit, and nothing ever pushes: the sheet tells the user to push by hand.
//
// State is one readonly snapshot, replaced on every change; observers use subscribe().

import { access, copyFile, mkdir, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import type { KeyValueStore } from './platform.ts';
import type { ExportKind, ExportParams, ExportProgress, ExportResult, HoldSelection, PublishResult, PublishService, QRParams, Site, StageResult, CommitResult } from './publish-protocol.ts';
import { TalkPackage } from './talk-package.ts';

/** Where the two site repositories are (Settings). There is no default path, so nothing is ever staged into a repository the user did not choose. */
export class SiteSettings {
  static readonly personalKey = 'site.personal.repo';
  static readonly labKey = 'site.lab.repo';

  constructor(private readonly store: KeyValueStore) {}

  static key(site: Site): string { return site === 'personal' ? SiteSettings.personalKey : SiteSettings.labKey; }

  /** The repository path for a site, or undefined when it is not set. */
  repo(site: Site): string | undefined {
    const v = this.store.get(SiteSettings.key(site));
    const s = typeof v === 'string' ? v.trim() : '';
    return s === '' ? undefined : s;
  }

  setRepo(path: string | undefined, site: Site): void {
    const p = path?.trim() ?? '';
    if (p === '') this.store.remove(SiteSettings.key(site));
    else this.store.set(SiteSettings.key(site), p);
  }
}

export type Phase = { kind: 'idle' } | { kind: 'running' } | { kind: 'done' } | { kind: 'failed'; message: string };
const IDLE: Phase = { kind: 'idle' };
const RUNNING: Phase = { kind: 'running' };
const DONE: Phase = { kind: 'done' };
const failed = (message: string): Phase => ({ kind: 'failed', message });

export interface ExportState {
  kind: ExportKind;
  done: number;
  total: number;
  phase: Phase;
  result: ExportResult | undefined;
  /** Where the user chose to save it (the PDF, or the folder of PNGs), once copied there. */
  saved: string | undefined;
}

export const exportFraction = (e: ExportState): number => (e.total > 0 ? e.done / e.total : 0);

export function exportLabel(e: ExportState): string {
  switch (e.phase.kind) {
    case 'running': return e.total > 0 ? `Rendering frame ${e.done} of ${e.total}…` : 'Building…';
    case 'done': return `${e.result?.frames ?? 0} ${e.kind === 'pdf' ? 'pages' : 'frames'} in ${Math.round((e.result?.ms ?? 0) / 1000)} s`;
    case 'failed': return e.phase.message;
    case 'idle': return '';
  }
}

export interface SiteStage {
  phase: Phase;
  result: StageResult | undefined;
  commit: CommitResult | undefined;
  message: string;
}
const EMPTY_STAGE: SiteStage = { phase: IDLE, result: undefined, commit: undefined, message: '' };

export type QRField = 'qrPaper' | 'qrSlides' | 'qrPackage';

export interface PublishState {
  // The sheet's fields.
  slug: string;
  /** The publication to link the slides from (an id like "pub-079", or the title); optional. */
  paperEntry: string;
  /** The talk's title, for the default commit message. */
  talkTitle: string;
  phase: Phase;
  result: PublishResult | undefined;
  /** Where the user saved a copy of the public page. */
  savedCopy: string | undefined;
  export: ExportState | undefined;
  stages: Readonly<Partial<Record<Site, SiteStage>>>;
  // QR codes for the title and end card (talk.qr).
  qrPaper: string;
  qrSlides: string;
  qrPackage: string;
  qrPhase: Phase;
  qrFiles: readonly string[];
}

const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const URL_RE = /^https?:\/\/\S+$/;

export interface PublishModelOptions {
  service?: PublishService;
  settings?: SiteSettings;
  /** Copies built files to where the user chose (defaults to ExportFiles.copy). */
  copy?: typeof ExportFiles.copy;
}

export interface ExportOptions {
  holds?: HoldSelection;
  around?: number;
  /** Where to copy the result: the PDF's file, or the PNGs' folder (created). */
  saveTo?: string;
}

export class PublishModel {
  service: PublishService | undefined;
  settings: SiteSettings;
  private readonly copy: typeof ExportFiles.copy;
  private current: PublishState = {
    slug: '', paperEntry: '', talkTitle: '', phase: IDLE, result: undefined, savedCopy: undefined, export: undefined, stages: {},
    qrPaper: '', qrSlides: '', qrPackage: '', qrPhase: IDLE, qrFiles: [],
  };
  private readonly listeners = new Set<() => void>();

  constructor(options: PublishModelOptions = {}) {
    this.service = options.service;
    this.settings = options.settings ?? new SiteSettings({ get: () => undefined, set: () => {}, remove: () => {} });
    this.copy = options.copy ?? ExportFiles.copy;
  }

  get state(): PublishState { return this.current; }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private update(patch: Partial<PublishState>): void {
    this.current = { ...this.current, ...patch };
    for (const l of [...this.listeners]) l();
  }

  setSlug(slug: string): void { this.update({ slug }); }
  setPaperEntry(paperEntry: string): void { this.update({ paperEntry }); }
  setQR(field: 'paper' | 'slides' | 'package', value: string): void {
    this.update(field === 'paper' ? { qrPaper: value } : field === 'slides' ? { qrSlides: value } : { qrPackage: value });
  }

  /** A new talk was opened: forget the last one's results. */
  reset(talkFolder: string | undefined, title = ''): void {
    this.update({
      slug: talkFolder === undefined ? '' : talkSlug(TalkPackage.name(talkFolder)), paperEntry: '', talkTitle: title,
      phase: IDLE, result: undefined, export: undefined, stages: {},
      qrPaper: '', qrSlides: '', qrPackage: '', qrPhase: IDLE, qrFiles: [],
    });
  }

  // Publish

  /** Letters, digits, . _ - (the sidecar's rule); undefined when fine. */
  get slugProblem(): string | undefined {
    const { slug } = this.current;
    if (slug === '') return 'Enter a name for the file.';
    return SLUG_RE.test(slug) && !slug.includes('..') ? undefined : 'Use letters, digits, dots, dashes and underscores.';
  }

  get canPublish(): boolean { return this.service !== undefined && this.slugProblem === undefined && this.current.phase.kind !== 'running'; }

  /** Where the file will be written, relative to the talk. */
  get outputPath(): string { return `build/public/${this.current.slug === '' ? '…' : this.current.slug}.html`; }

  get publishedPath(): string | undefined { return this.current.result?.path; }

  /** Builds the public page into build/public (where staging on a site reads it) and, with `saveTo`, copies it to the file the user chose. */
  async publish(saveTo?: string): Promise<void> {
    const service = this.service;
    if (!this.canPublish || !service) return;
    this.update({ phase: RUNNING, savedCopy: undefined });
    let r: PublishResult;
    try {
      r = await service.publish({ slug: this.current.slug });
    } catch (e) {
      this.update({ result: undefined, phase: failed(messageOf(e)) });
      return;
    }
    // A new file: earlier staging is stale.
    this.update({ result: r, stages: {} });
    try {
      const savedCopy = saveTo === undefined ? undefined : await this.copy([r.path], saveTo, false);
      this.update({ savedCopy, phase: DONE });
    } catch (e) {
      this.update({ phase: failed(`Built, but could not save to ${saveTo ?? '?'}: ${messageOf(e)}`) });
    }
  }

  /** Copies the last public page to a file the user chose. */
  async saveCopy(to: string): Promise<void> {
    const r = this.current.result;
    if (!r) return;
    try {
      this.update({ savedCopy: await this.copy([r.path], to, false) });
    } catch (e) {
      this.update({ phase: failed(messageOf(e)) });
    }
  }

  // Export

  get exporting(): boolean { return this.current.export?.phase.kind === 'running'; }

  private updateExport(patch: Partial<ExportState>): void {
    const e = this.current.export;
    if (e) this.update({ export: { ...e, ...patch } });
  }

  /** Renders into the talk's build/export and, with `saveTo`, copies the result there: the PDF to that file, the PNGs (and their manifest) into that folder, which is created. */
  async runExport(kind: ExportKind, options: ExportOptions = {}): Promise<void> {
    const service = this.service;
    if (!service || this.exporting) return;
    this.update({ export: { kind, done: 0, total: 0, phase: RUNNING, result: undefined, saved: undefined } });
    const params: ExportParams = { kind, holds: options.holds ?? 'all', ...(options.around === undefined ? {} : { around: options.around }) };
    try {
      const r = await service.export(params);
      if (options.saveTo !== undefined) {
        const files = kind === 'png' && !r.files.includes(join(r.dir, 'manifest.json')) && (await ExportFiles.exists(join(r.dir, 'manifest.json')))
          ? [...r.files, join(r.dir, 'manifest.json')]
          : r.files;
        this.updateExport({ saved: await this.copy(files, options.saveTo, kind === 'png') });
      }
      this.updateExport({ result: r, done: r.frames, total: r.frames, phase: DONE });
    } catch (e) {
      this.updateExport({ phase: failed(messageOf(e)) });
    }
  }

  /** talk.exportProgress. */
  applyProgress(p: ExportProgress): void {
    const e = this.current.export;
    if (!e || e.phase.kind !== 'running' || e.kind !== p.kind) return;
    this.updateExport({ done: p.done, total: p.total });
  }

  dismissExport(): void { if (!this.exporting) this.update({ export: undefined }); }

  // Stage and commit

  stage(site: Site): SiteStage { return this.current.stages[site] ?? EMPTY_STAGE; }

  private updateStage(site: Site, patch: Partial<SiteStage>): void {
    this.update({ stages: { ...this.current.stages, [site]: { ...this.stage(site), ...patch } } });
  }

  canStage(site: Site): boolean {
    return this.current.result !== undefined && this.settings.repo(site) !== undefined && this.service !== undefined && this.stage(site).phase.kind !== 'running';
  }

  async stageOnSite(site: Site): Promise<void> {
    const service = this.service;
    const repo = this.settings.repo(site);
    if (!this.canStage(site) || !service || repo === undefined) return;
    this.updateStage(site, { phase: RUNNING, commit: undefined });
    const paper = this.current.paperEntry.trim();
    try {
      const r = await service.stage({ site, repo, slug: this.current.slug, ...(paper === '' ? {} : { paperEntry: paper }) });
      this.updateStage(site, { result: r, phase: DONE, message: this.stage(site).message === '' ? this.defaultCommitMessage : this.stage(site).message });
    } catch (e) {
      this.updateStage(site, { result: undefined, phase: failed(messageOf(e)) });
    }
  }

  get defaultCommitMessage(): string {
    const { slug, talkTitle } = this.current;
    return `Add talk slides (${slug}): ${talkTitle === '' ? slug : talkTitle}`;
  }

  setCommitMessage(site: Site, message: string): void { this.updateStage(site, { message }); }

  /** Something to commit, and the user has not committed it yet. */
  canCommit(site: Site): boolean {
    const s = this.stage(site);
    return s.phase.kind === 'done' && s.commit === undefined && (s.result?.files.some((f) => f.status !== 'unchanged') ?? false) && s.message.trim() !== '';
  }

  /** Runs only from the Commit button. Commits the staged files in that repository; never pushes. */
  async commit(site: Site): Promise<void> {
    const service = this.service;
    const staged = this.stage(site).result;
    if (!this.canCommit(site) || !service || !staged) return;
    const message = this.stage(site).message;
    this.updateStage(site, { phase: RUNNING });
    const paths = staged.files.filter((f) => f.status !== 'unchanged').map((f) => f.path);
    try {
      this.updateStage(site, { commit: await service.commit({ repo: staged.repo, paths, message }), phase: DONE });
    } catch (e) {
      this.updateStage(site, { phase: failed(messageOf(e)) });
    }
  }

  // QR codes

  /** At least one field holds a URL, and none holds something that is not one. */
  get canMakeQRCodes(): boolean {
    const { qrPaper, qrSlides, qrPackage, qrPhase } = this.current;
    const fields = [qrPaper, qrSlides, qrPackage].map((s) => s.trim()).filter((s) => s !== '');
    return this.service !== undefined && fields.length > 0 && fields.every((f) => URL_RE.test(f)) && qrPhase.kind !== 'running';
  }

  /** Writes assets/qr-<name>.svg into the talk for each URL given. */
  async makeQRCodes(): Promise<void> {
    const service = this.service;
    if (!this.canMakeQRCodes || !service) return;
    this.update({ qrPhase: RUNNING });
    const url = (s: string) => (URL_RE.test(s.trim()) ? s.trim() : undefined);
    const { qrPaper, qrSlides, qrPackage } = this.current;
    const params: QRParams = {};
    const paper = url(qrPaper), slides = url(qrSlides), pkg = url(qrPackage);
    if (paper) params.paper = paper;
    if (slides) params.slides = slides;
    if (pkg) params.package = pkg;
    try {
      this.update({ qrFiles: (await service.qrCodes(params)).files, qrPhase: DONE });
    } catch (e) {
      this.update({ qrFiles: [], qrPhase: failed(messageOf(e)) });
    }
  }
}

// Helpers

/** A file-name slug for a talk: ASCII letters and digits, dots, single dashes; "talk" when nothing is left. */
export function talkSlug(s: string): string {
  const folded = s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  let out = '';
  for (const ch of folded) {
    if (/^[a-z0-9]$/.test(ch) || ch === '.') out += ch;
    else if (!out.endsWith('-')) out += '-';
  }
  const trimmed = out.replace(/^[-.]+|[-.]+$/g, '');
  return trimmed === '' ? 'talk' : trimmed;
}

export function shellQuote(s: string): string {
  return /^[A-Za-z0-9/._-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`;
}

/** What the sheet tells the user after a commit: pushing is theirs to do. */
export const pushHint = (repo: string): string => `Committed, not pushed. Check it, then push it yourself: cd ${shellQuote(repo)} && git push`;

export const megabytes = (bytes: number): string => `${(bytes / 1e6).toFixed(2)} MB`;

export function formatDuration(seconds: number): string {
  const t = Math.round(seconds);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Copies what the sidecar wrote under build/ to where the user chose (save dialogs). */
export const ExportFiles = {
  /**
   * `folder` false: the single file becomes `destination` (replacing it). `folder` true: the files
   * go into `destination`, created if needed, replacing same-named files. Returns `destination`.
   */
  async copy(files: readonly string[], destination: string, folder: boolean): Promise<string> {
    if (folder) {
      await mkdir(destination, { recursive: true });
      for (const f of files) await replaceFile(f, join(destination, basename(f)));
      return destination;
    }
    const [first] = files;
    if (first === undefined) throw new Error('no file to copy');
    await replaceFile(first, destination);
    return destination;
  },

  async exists(path: string): Promise<boolean> {
    try {
      await access(path);
      return true;
    } catch {
      return false;
    }
  },
};

async function replaceFile(src: string, dst: string): Promise<void> {
  if (resolve(src) === resolve(dst)) return;
  const tmp = join(dirname(dst), `.${basename(dst)}.sage-tmp-${randomUUID()}`);
  try {
    await copyFile(src, tmp);
    await rename(tmp, dst);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}
