// SAGE_SELFTEST, publish and export (SelfTestPublish.swift) on a temp copy of the talk: publishes
// it, exports a 3-page PDF and PNGs around a hold, saves copies where a Save dialog would, writes
// a QR code into its assets, stages the public file into two temp repositories laid out like the
// websites (never the real ones: the step swaps in its own settings), commits in one of them as
// the Commit button does, and writes
//   publish-sheet.png            the Publish sheet after staging (and -staged.png, scrolled)
//   publish-sheet-committed.png  after the commit
//   export-sheet.png             the export sheet when the PDF finished
//   publish.txt                  what each call returned
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, join } from 'node:path';
import { megabytes, SiteSettings } from '@sage/app-core/publish-model';
import type { App } from '../app.ts';
import { publishFeature } from '../publish/install.ts';
import type { PublishController } from '../publish/publish-controller.ts';
import { sleep, waitFor, type SelfTestContext } from './runner.ts';
import { booted, tempCopy } from './steps-canvas.ts';
import { captureSheet, commits, pdfPages, pngSize, siteRepo, status } from './steps-publish-support.ts';
import { captureRetrying } from '../platform/capture.ts';

const names = (files: readonly string[]) => files.map((f) => basename(f));

export async function publishStep(app: App, ctx: SelfTestContext, source: string): Promise<void> {
  if (!source || !existsSync(join(source, 'talk.json'))) return; // publishing needs a beat-format talk
  const { copy, remove } = tempCopy(source, 'publish');
  const base = join(copy, '..');
  const log: string[] = [];
  const settings = app.settings;
  const saved = [settings.get(SiteSettings.personalKey), settings.get(SiteSettings.labKey)];
  const pub = publishFeature(app).publish;
  try {
    await run(app, ctx, pub, realpathSync(copy), base, log);
  } finally {
    pub.hidePublish();
    pub.hideExport();
    const restore = (key: string, v: unknown) => { if (v === undefined) settings.remove(key); else settings.set(key, v); };
    restore(SiteSettings.personalKey, saved[0]);
    restore(SiteSettings.labKey, saved[1]);
    pub.sync();
    ctx.write('publish.txt', log.join('\n') + '\n');
    remove();
  }
}

async function run(app: App, ctx: SelfTestContext, pub: PublishController, copy: string, base: string, log: string[]): Promise<void> {
  await app.openPath(copy);
  const opened = await waitFor(60, () => booted(app, copy) && app.store.state.document.holds.length >= 3 && pub.canPublish);
  if (!ctx.check(opened, 'publish: temp copy opened')) return;
  const m = pub.model;
  const holdCount = app.store.state.document.holds.length;

  // Settings of its own: two temp repositories, never the user's.
  const personal = siteRepo(join(base, 'personal-site'), false);
  const lab = siteRepo(join(base, 'lab-site'), true);
  if (!ctx.check(!!personal && !!lab, 'publish: temp site repositories') || !personal || !lab) return;
  publishFeature(app).settings.setRepo('personal', personal);
  publishFeature(app).settings.setRepo('lab', lab);

  // 1. Publish.
  ctx.check(m.state.slug === 'talk', `publish: the slug defaults to the folder name (${m.state.slug})`);
  m.setSlug('selftest-talk');
  pub.showPublish();
  ctx.check(app.store.state.publish.showingPublish, 'publish: File > Publish… opens the sheet');
  pub.hidePublish();
  await m.publish();
  const r = m.state.result;
  if (!ctx.check(!!r, `publish: published (${JSON.stringify(m.state.phase)})`) || !r) return;
  ctx.check(r.path.endsWith('/build/public/selftest-talk.html') && existsSync(r.path) && r.holds > 0 && r.holds < holdCount,
    `publish: wrote ${basename(r.path)}, ${megabytes(r.bytes)}, ${r.holds} of ${holdCount} holds`);
  ctx.check(r.warnings.length === 0, `publish: no private-text warnings (${JSON.stringify(r.warnings.map((w) => w.message))})`);
  log.push(`publish: ${r.path} ${r.bytes} bytes, ${r.holds} holds, ${r.duration} s, ${r.warnings.length} warnings`);

  await exportChecks(app, ctx, pub, log);
  await saveChecks(ctx, pub, base, log);

  // QR codes into the copy's assets/.
  m.setQR('slides', 'https://example.org/talks/selftest-talk.html');
  await m.makeQRCodes();
  const qrFile = join(copy, 'assets/qr-slides.svg');
  const qr = existsSync(qrFile) ? readFileSync(qrFile, 'utf8') : '';
  ctx.check(m.state.qrFiles.join(',') === 'assets/qr-slides.svg' && qr.startsWith('<svg') && qr.includes('<path'),
    `qr: wrote assets/qr-slides.svg (${JSON.stringify(m.state.qrPhase)})`);

  await stageChecks(app, ctx, pub, personal, lab, log);
  await settingsWindowCheck(app, ctx, personal, lab);
}

/** Edit > Settings… shows both repositories in its own window (hidden in the self-test). */
async function settingsWindowCheck(app: App, ctx: SelfTestContext, personal: string, lab: string): Promise<void> {
  await app.dispatch({ type: 'settings.open' });
  const wc = app.views.get('settings')?.webContents;
  const values = async () => (wc ? String(await wc.executeJavaScript(
    `[...document.querySelectorAll('.settings-window input')].map((i) => i.value).join('|')`, true)) : '');
  const want = `${personal}|${lab}`;
  const shown = await waitFor(15, async () => (await values()) === want);
  ctx.check(shown, `settings: the Settings window shows both repositories (${await values()})`);
  if (wc) {
    wc.setBackgroundThrottling(false);
    await sleep(300);
    const img = await captureRetrying(async () => wc.capturePage());
    if (!img.isEmpty()) ctx.write('settings.png', img.toPNG());
  }
  app.views.get('settings')?.close();
}

async function exportChecks(app: App, ctx: SelfTestContext, pub: PublishController, log: string[]): Promise<void> {
  const m = pub.model;
  // A PDF of holds 1-3, watching the progress arrive through talk.exportProgress.
  let seen = 0;
  const watch = app.store.subscribe((s) => { if (s.publish.exporting) seen = Math.max(seen, s.publish.export?.done ?? 0); });
  app.store.patch('publish', { showingExport: true });
  await m.runExport('pdf', { holds: [1, 2, 3] });
  watch();
  const e = m.state.export;
  const pdf = e?.result?.files[0];
  const info = pdf ? await pdfPages(pdf) : undefined;
  if (info && pdf) {
    ctx.check(info.pages === 3 && info.width === 1920 && info.height === 1080, `export: PDF has ${info.pages} pages of ${info.width}x${info.height} points`);
    ctx.check(seen >= 1, `export: progress arrived while rendering (saw frame ${seen} of 3)`);
    log.push(`pdf: ${pdf} ${app.store.state.publish.export?.label ?? ''}`);
  } else {
    ctx.check(false, `export: PDF written (${app.store.state.publish.export?.label ?? '-'})`);
  }
  ctx.check(await captureSheet(app, ctx, 'export', 'export-sheet.png'), 'export: the export sheet shows the finished PDF');
  pub.hideExport();

  // PNGs around hold 2.
  await m.runExport('png', { holds: [2], around: 0.5 });
  const pngs = m.state.export?.result?.files ?? [];
  const sizes = pngs.map(pngSize);
  ctx.check(names(pngs).join(',') === 'hold-02-before.png,hold-02.png,hold-02-after.png' && sizes.every((s) => s === '1920x1080') && sizes.length === 3,
    `export: PNGs ${JSON.stringify(names(pngs))} at ${JSON.stringify(sizes)}`);
}

/** Saved where the user chose (what the Save dialogs hand over); build/ keeps its own copies. */
async function saveChecks(ctx: SelfTestContext, pub: PublishController, base: string, log: string[]): Promise<void> {
  const m = pub.model;
  const chosen = join(base, 'Chosen Folder');
  mkdirSync(chosen, { recursive: true });
  const savedPDF = join(chosen, 'My Talk.pdf');
  await m.runExport('pdf', { holds: [1], saveTo: savedPDF });
  const one = await pdfPages(savedPDF);
  const built = m.state.export?.result?.files[0] ?? '';
  ctx.check(m.state.export?.saved === savedPDF && one?.pages === 1 && existsSync(built),
    `save: the PDF went to the chosen file (${m.state.export?.saved ? basename(m.state.export.saved) : JSON.stringify(m.state.export?.phase)})`);
  const pngDir = join(chosen, 'My Talk PNGs');
  await m.runExport('png', { holds: [2], saveTo: pngDir });
  const listing = existsSync(pngDir) ? readdirSync(pngDir).sort() : [];
  ctx.check(listing.join(',') === 'hold-02.png,manifest.json', `save: the PNGs went into a new folder (${JSON.stringify(listing)})`);
  const savedHTML = join(chosen, 'selftest-talk.html');
  await m.publish(savedHTML);
  const page = existsSync(savedHTML) ? readFileSync(savedHTML) : Buffer.alloc(0);
  const builtPage = m.state.result ? readFileSync(m.state.result.path) : Buffer.alloc(0);
  ctx.check(m.state.savedCopy === savedHTML && page.length > 0 && page.equals(builtPage),
    `save: the web page went to the chosen file, identical to build/public (${page.length} bytes)`);
  log.push(`saved: ${listing.length} PNG files, ${page.length} bytes of HTML`);
}

async function stageChecks(app: App, ctx: SelfTestContext, pub: PublishController, personal: string, lab: string, log: string[]): Promise<void> {
  const m = pub.model;
  // Stage on both temp sites; nothing is committed.
  m.setPaperEntry('pub-002');
  await m.stageOnSite('personal');
  await m.stageOnSite('lab');
  const ps = m.stage('personal'), ls = m.stage('lab');
  const files = ps.result?.files.map((f) => `${f.path}=${f.status}`) ?? [JSON.stringify(ps.phase)];
  ctx.check(ps.result?.files.map((f) => f.status).join(',') === 'added,modified,modified' && (ps.result?.diff.includes('+    - label: "slides"') ?? false),
    `stage: personal site gets the file, the talk and the paper's slides link (${JSON.stringify(files)})`);
  ctx.check(ls.result?.files.map((f) => f.status).join(',') === 'added,unchanged,unchanged' && ls.result?.notes.length === 2,
    "stage: lab site gets the file only; its generated YAML is left alone");
  ctx.check(commits(personal) === 1 && commits(lab) === 1, 'stage: nothing committed in either repository');
  log.push(`stage personal:\n${ps.result?.diff ?? '-'}`);
  log.push(`stage lab: ${JSON.stringify(ls.result?.notes ?? [])}`);
  pub.showPublish();
  ctx.check(await captureSheet(app, ctx, 'publish', 'publish-sheet.png'), 'publish: the Publish sheet shows the result and the staged sites');
  await captureSheet(app, ctx, 'publish', 'publish-sheet-staged.png', 'publish.site.personal');

  // The Commit button, in the personal repository only.
  ctx.check(m.canCommit('personal'), 'commit: the button is enabled after staging');
  await m.commit('personal');
  const c = m.stage('personal').commit;
  ctx.check(!!c && commits(personal) === 2 && commits(lab) === 1 && status(personal) === '',
    `commit: one commit in the personal repository (${c?.summary.split('\n')[0] ?? 'none'}), none in the lab one`);
  log.push(`commit: ${c?.summary ?? '-'}`);
  await sleep(200);
  await captureSheet(app, ctx, 'publish', 'publish-sheet-committed.png', 'publish.site.personal');
}
