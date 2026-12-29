// The Publish sheet's model against a fake service: publish, export progress, staging per site
// from the configured repos only, and a commit only on request.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { memoryStore } from '../src/platform.ts';
import * as P from '../src/publish-protocol.ts';
import { type ExportState, ExportFiles, PublishModel, SiteSettings, exportFraction, exportLabel, megabytes, pushHint, shellQuote, talkSlug, formatDuration } from '../src/publish-model.ts';
import { rpcFault } from '../src/sidecar-client.ts';
import { tempDir } from './support/temp.ts';

class FakeService implements P.PublishService {
  calls: string[] = [];
  stageParams: P.StageParams[] = [];
  commitParams: P.CommitParams[] = [];
  failPublish: string | undefined;
  holdExport = false;
  private gate: (() => void) | undefined;

  release(): void { this.gate?.(); this.gate = undefined; }

  async publish(p: P.PublishParams): Promise<P.PublishResult> {
    this.calls.push(`publish ${p.slug ?? '-'}`);
    if (this.failPublish) throw rpcFault(P.ErrorCode.publishFailed, this.failPublish);
    return {
      path: `/t/build/public/${p.slug ?? 'talk'}.html`, bytes: 1_418_823, holds: 44, duration: 244.8,
      warnings: [{ severity: 'warning', code: 'publish-private-text', message: 'private chapter label "One more thing" appears in a file the public build ships', file: 'scenes/end.html:14' }],
    };
  }
  async export(p: P.ExportParams): Promise<P.ExportResult> {
    this.calls.push(`export ${p.kind}`);
    if (this.holdExport) await new Promise<void>((r) => { this.gate = r; });
    return { kind: p.kind, dir: '/t/build/export', files: ['/t/build/export/t.pdf'], frames: 3, width: 1920, height: 1080, ms: 2400, errors: [] };
  }
  async stage(p: P.StageParams): Promise<P.StageResult> {
    this.calls.push(`stage ${p.site}`);
    this.stageParams.push(p);
    return {
      site: p.site, repo: p.repo, url: `/talks/${p.slug}.html`,
      files: [
        { path: `public/talks/${p.slug}.html`, status: 'added' },
        { path: 'src/content/talks.yaml', status: p.site === 'lab' ? 'unchanged' : 'modified' },
      ],
      diff: `public/talks/${p.slug}.html: new file, 1.42 MB\n`,
      notes: p.site === 'lab' ? ['src/content/talks.yaml is generated'] : [],
    };
  }
  async qrCodes(p: P.QRParams): Promise<P.QRResult> {
    this.calls.push('qr');
    return { files: [p.paper ? 'assets/qr-paper.svg' : undefined, p.slides ? 'assets/qr-slides.svg' : undefined].filter((f) => f !== undefined) };
  }
  async commit(p: P.CommitParams): Promise<P.CommitResult> {
    this.calls.push(`commit ${p.repo}`);
    this.commitParams.push(p);
    return { commit: 'a'.repeat(40), summary: 'aaaaaaa Add the talk' };
  }
}

function settings(personal: string | undefined = '/tmp/personal-site', lab?: string): SiteSettings {
  const s = new SiteSettings(memoryStore());
  s.setRepo(personal, 'personal');
  s.setRepo(lab, 'lab');
  return s;
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe('SiteSettings', () => {
  it('stores trimmed paths and has no default', () => {
    const store = memoryStore();
    const s = new SiteSettings(store);
    expect(s.repo('personal')).toBeUndefined();
    expect(s.repo('lab')).toBeUndefined();
    s.setRepo('  /home/x/site \n', 'lab');
    expect(s.repo('lab')).toBe('/home/x/site');
    expect(store.get(SiteSettings.labKey)).toBe('/home/x/site');
    s.setRepo('', 'lab');
    expect(s.repo('lab')).toBeUndefined();
    s.setRepo('/p', 'personal');
    s.setRepo(undefined, 'personal');
    expect(store.get(SiteSettings.personalKey)).toBeUndefined();
    store.set(SiteSettings.personalKey, 42);
    expect(s.repo('personal')).toBeUndefined();
    store.set(SiteSettings.personalKey, '   ');
    expect(s.repo('personal')).toBeUndefined();
  });
});

describe('PublishModel', () => {
  it('defaults the slug to the folder and validates it', () => {
    const m = new PublishModel();
    m.reset('/talks/ISSTA 2026 Talk', 'T');
    expect(m.state.slug).toBe('issta-2026-talk');
    expect(m.slugProblem).toBeUndefined();
    expect(m.outputPath).toBe('build/public/issta-2026-talk.html');
    m.reset('/talks/ISSTA 2026 Talk.talk', 'T');
    expect(m.state.slug).toBe('issta-2026-talk'); // a .talk package's extension is not part of the slug
    m.setSlug('../evil');
    expect(m.slugProblem).toBeDefined();
    m.setSlug('a..b');
    expect(m.slugProblem).toBeDefined();
    m.setSlug('');
    expect(m.slugProblem).toBe('Enter a name for the file.');
    expect(m.outputPath).toBe('build/public/….html');
    m.reset(undefined);
    expect(m.state.slug).toBe('');
    expect(talkSlug('Café: Déjà vu!')).toBe('cafe-deja-vu');
    expect(talkSlug('!!!')).toBe('talk');
    expect(talkSlug('v1.2 Final')).toBe('v1.2-final');
  });

  it('publishes and shows warnings', async () => {
    const fake = new FakeService();
    const m = new PublishModel({ service: fake, settings: settings() });
    m.reset('/t/issta26');
    expect(m.canPublish).toBe(true);
    await m.publish();
    expect(m.state.phase).toStrictEqual({ kind: 'done' });
    expect(m.state.result?.warnings.map((w) => w.code)).toStrictEqual(['publish-private-text']);
    expect(m.publishedPath).toBe('/t/build/public/issta26.html');
    expect(fake.calls).toStrictEqual(['publish issta26']);

    fake.failPublish = 'publish failed: missing asset';
    await m.publish();
    expect(m.state.phase).toStrictEqual({ kind: 'failed', message: 'publish failed: missing asset' });
    expect(m.state.result).toBeUndefined();
    expect(m.publishedPath).toBeUndefined();
    expect(m.canStage('personal')).toBe(false);
  });

  it('does nothing without a service or with a bad slug', async () => {
    const m = new PublishModel();
    m.reset('/t/x');
    expect(m.canPublish).toBe(false);
    await m.publish();
    await m.runExport('pdf');
    await m.stageOnSite('personal');
    await m.commit('personal');
    await m.makeQRCodes();
    expect(m.state.phase).toStrictEqual({ kind: 'idle' });
    expect(m.state.export).toBeUndefined();
    const fake = new FakeService();
    const bad = new PublishModel({ service: fake });
    bad.setSlug('no good');
    await bad.publish();
    expect(fake.calls).toStrictEqual([]);
  });

  it('reports export progress, then the result', async () => {
    const fake = new FakeService();
    fake.holdExport = true;
    const m = new PublishModel({ service: fake });
    const seen: boolean[] = [];
    const off = m.subscribe(() => seen.push(m.exporting));
    const task = m.runExport('pdf');
    await tick();
    expect(m.exporting).toBe(true);
    expect(exportLabel(m.state.export!)).toBe('Building…');
    m.applyProgress({ kind: 'pdf', done: 2, total: 3 });
    expect(exportFraction(m.state.export!)).toBe(2 / 3);
    expect(exportLabel(m.state.export!)).toBe('Rendering frame 2 of 3…');
    m.applyProgress({ kind: 'png', done: 3, total: 3 }); // another kind: ignored
    expect(m.state.export?.done).toBe(2);
    m.dismissExport(); // still running: stays
    expect(m.state.export).toBeDefined();
    await m.runExport('png'); // one at a time
    fake.release();
    await task;
    expect(m.state.export?.phase).toStrictEqual({ kind: 'done' });
    expect(m.state.export?.result?.files).toStrictEqual(['/t/build/export/t.pdf']);
    expect(exportLabel(m.state.export!)).toBe('3 pages in 2 s');
    expect(fake.calls).toStrictEqual(['export pdf']);
    m.applyProgress({ kind: 'pdf', done: 1, total: 3 }); // finished: ignored
    expect(m.state.export?.done).toBe(3);
    m.dismissExport();
    expect(m.state.export).toBeUndefined();
    off();
    expect(seen.length).toBeGreaterThan(2);
  });

  it('labels each export phase', () => {
    const base: ExportState = { kind: 'png', done: 0, total: 0, phase: { kind: 'idle' }, result: undefined, saved: undefined };
    expect(exportLabel(base)).toBe('');
    expect(exportLabel({ ...base, phase: { kind: 'failed', message: 'boom' } })).toBe('boom');
    expect(exportFraction(base)).toBe(0);
    expect(exportLabel({ ...base, phase: { kind: 'done' } })).toBe('0 frames in 0 s');
  });

  it('copies exports to the chosen file or folder', async () => {
    const dir = tempDir('sage-exportfiles-');
    const build = join(dir, 'talk/build/export');
    mkdirSync(build, { recursive: true });
    const pdf = join(build, 'talk.pdf'), a = join(build, 'hold-01.png'), b = join(build, 'hold-02.png');
    writeFileSync(pdf, 'pdf'); writeFileSync(a, 'a'); writeFileSync(b, 'b');

    // A file: written there, and an existing file is replaced.
    const dest = join(dir, 'Desktop/My Talk.pdf');
    mkdirSync(join(dir, 'Desktop'), { recursive: true });
    writeFileSync(dest, 'old');
    expect(await ExportFiles.copy([pdf], dest, false)).toBe(dest);
    expect(readFileSync(dest, 'utf8')).toBe('pdf');
    expect(existsSync(pdf)).toBe(true); // the build copy stays
    expect(await ExportFiles.copy([dest], dest, false)).toBe(dest); // onto itself: untouched

    // A folder: created, with every file in it, and again with the files replaced.
    const folder = join(dir, 'Desktop/My Talk PNGs');
    await ExportFiles.copy([a, b], folder, true);
    await ExportFiles.copy([a, b], folder, true);
    expect(readdirSync(folder).sort()).toStrictEqual(['hold-01.png', 'hold-02.png']);
    expect(readdirSync(join(dir, 'Desktop')).every((n) => !n.includes('sage-tmp'))).toBe(true);
    await expect(ExportFiles.copy([], dest, false)).rejects.toThrow('no file to copy');
  });

  it('saves a copy of the published page and the export', async () => {
    const dir = tempDir('sage-save-');
    const built = join(dir, 'build/public/x.html');
    mkdirSync(join(dir, 'build/public'), { recursive: true });
    writeFileSync(built, '<html>');
    const exportDir = join(dir, 'build/export');
    mkdirSync(exportDir, { recursive: true });
    const [f1, f2, manifest] = ['hold-01.png', 'hold-02.png', 'manifest.json'].map((n) => join(exportDir, n));
    for (const f of [f1!, f2!, manifest!]) writeFileSync(f, 'x');
    const service = new FakeService();
    service.publish = async () => ({ path: built, bytes: 6, holds: 1, duration: 1, warnings: [] });
    service.export = async (p) => ({ kind: p.kind, dir: exportDir, files: [f1!, f2!], frames: 2, width: 1920, height: 1080, ms: 10, errors: [] });
    const m = new PublishModel({ service });
    m.reset(join(dir, 'x'));
    const out = join(dir, 'out.html');
    await m.publish(out);
    expect(m.state.savedCopy).toBe(out);
    expect(readFileSync(out, 'utf8')).toBe('<html>');
    const out2 = join(dir, 'again.html');
    await m.saveCopy(out2);
    expect(m.state.savedCopy).toBe(out2);

    const pngs = join(dir, 'pngs');
    await m.runExport('png', { saveTo: pngs });
    expect(m.state.export?.saved).toBe(pngs);
    expect(readdirSync(pngs).sort()).toStrictEqual(['hold-01.png', 'hold-02.png', 'manifest.json']);
  });

  it('keeps the built page when a save fails', async () => {
    const fake = new FakeService(); // its paths do not exist: the copy fails
    const m = new PublishModel({ service: fake, settings: settings() });
    m.reset('/t/issta26');
    await m.publish('/nonexistent-dir-x/issta26.html');
    const phase = m.state.phase;
    expect(phase.kind).toBe('failed');
    expect(phase.kind === 'failed' && phase.message.startsWith('Built, but could not save to /nonexistent-dir-x/issta26.html')).toBe(true);
    expect(m.state.result).toBeDefined(); // the build in build/public is still there
    expect(m.state.savedCopy).toBeUndefined();
    await m.saveCopy('/nonexistent-dir-x/b.html');
    expect(m.state.phase.kind).toBe('failed');
    await m.runExport('pdf', { saveTo: '/nonexistent-dir-x/t.pdf' });
    expect(m.state.export?.phase.kind).toBe('failed');
    const empty = new PublishModel({ service: fake });
    await empty.saveCopy('/x'); // nothing published yet
    expect(empty.state.phase).toStrictEqual({ kind: 'idle' });
  });

  it('stages only configured sites and commits only on request', async () => {
    const fake = new FakeService();
    const m = new PublishModel({ service: fake, settings: settings('/tmp/personal-site') });
    m.reset('/t/issta26', 'UI Repair');
    expect(m.canStage('personal')).toBe(false); // publish first
    await m.publish();
    expect(m.canStage('personal')).toBe(true);
    expect(m.canStage('lab')).toBe(false); // no repo configured: never guessed

    m.setPaperEntry('  pub-079 ');
    await m.stageOnSite('personal');
    await m.stageOnSite('lab');
    expect(fake.stageParams).toStrictEqual([{ site: 'personal', repo: '/tmp/personal-site', slug: 'issta26', paperEntry: 'pub-079' }]);
    const s = m.stage('personal');
    expect(s.phase).toStrictEqual({ kind: 'done' });
    expect(P.changedFiles(s.result!)).toStrictEqual(['public/talks/issta26.html', 'src/content/talks.yaml']);
    expect(s.message).toBe('Add talk slides (issta26): UI Repair');
    expect(fake.calls.some((c) => c.startsWith('commit'))).toBe(false); // staging never commits

    expect(m.canCommit('personal')).toBe(true);
    await m.commit('personal');
    expect(fake.commitParams).toStrictEqual([{ repo: '/tmp/personal-site', paths: ['public/talks/issta26.html', 'src/content/talks.yaml'], message: s.message }]);
    expect(m.stage('personal').commit?.summary).toBe('aaaaaaa Add the talk');
    expect(m.canCommit('personal')).toBe(false); // once
    expect(pushHint("/home/k/My Site")).toBe("Committed, not pushed. Check it, then push it yourself: cd '/home/k/My Site' && git push");

    // Publishing again makes the staged diff stale.
    await m.publish();
    expect(m.stage('personal').result).toBeUndefined();
  });

  it('uses the slug in the default message without a title, and a typed message wins', async () => {
    const fake = new FakeService();
    const m = new PublishModel({ service: fake, settings: settings() });
    m.reset('/t/x');
    await m.publish();
    expect(m.defaultCommitMessage).toBe('Add talk slides (x): x');
    m.setCommitMessage('personal', 'My words');
    expect(m.canCommit('personal')).toBe(false); // not staged yet
    await m.stageOnSite('personal');
    expect(m.stage('personal').message).toBe('My words');
    m.setCommitMessage('personal', '   ');
    expect(m.canCommit('personal')).toBe(false);
  });

  it('reports a failed stage and a failed commit', async () => {
    const fake = new FakeService();
    const m = new PublishModel({ service: fake, settings: settings() });
    m.reset('/t/x');
    await m.publish();
    fake.stage = async () => { throw rpcFault(P.ErrorCode.siteFailed, 'not a repository'); };
    await m.stageOnSite('personal');
    expect(m.stage('personal').phase).toStrictEqual({ kind: 'failed', message: 'not a repository' });
    fake.stage = FakeService.prototype.stage;
    await m.stageOnSite('personal');
    fake.commit = async () => { throw new Error('hook failed'); };
    await m.commit('personal');
    expect(m.stage('personal').phase).toStrictEqual({ kind: 'failed', message: 'hook failed' });
    expect(m.stage('personal').commit).toBeUndefined();
  });

  it('non-error rejections become text', async () => {
    const fake = new FakeService();
    fake.publish = () => Promise.reject('plain');
    const m = new PublishModel({ service: fake });
    m.reset('/t/x');
    await m.publish();
    expect(m.state.phase).toStrictEqual({ kind: 'failed', message: 'plain' });
  });

  it('QR codes need at least one valid URL', async () => {
    const fake = new FakeService();
    const m = new PublishModel({ service: fake });
    expect(m.canMakeQRCodes).toBe(false);
    m.setQR('paper', 'not a url');
    expect(m.canMakeQRCodes).toBe(false);
    m.setQR('paper', ' https://example.org/paper.pdf ');
    m.setQR('slides', 'https://example.org/talks/x.html');
    expect(m.canMakeQRCodes).toBe(true);
    await m.makeQRCodes();
    expect(m.state.qrPhase).toStrictEqual({ kind: 'done' });
    expect(m.state.qrFiles).toStrictEqual(['assets/qr-paper.svg', 'assets/qr-slides.svg']);
    fake.qrCodes = async () => { throw new Error('no'); };
    await m.makeQRCodes();
    expect(m.state.qrFiles).toStrictEqual([]);
    expect(m.state.qrPhase).toStrictEqual({ kind: 'failed', message: 'no' });
  });

  it('has nothing to commit when staging changed nothing', async () => {
    const fake = new FakeService();
    fake.stage = async (p) => ({ site: p.site, repo: p.repo, url: '/talks/x.html', files: [{ path: 'public/talks/x.html', status: 'unchanged' }], diff: '', notes: [] });
    const m = new PublishModel({ service: fake, settings: settings(undefined, '/tmp/lab') });
    m.reset('/t/x');
    await m.publish();
    await m.stageOnSite('lab');
    expect(m.stage('lab').phase).toStrictEqual({ kind: 'done' });
    expect(m.canCommit('lab')).toBe(false);
    await m.commit('lab');
    expect(fake.calls.some((c) => c.startsWith('commit'))).toBe(false);
  });

  it('formats sizes, durations and shell words', () => {
    expect(megabytes(1_418_823)).toBe('1.42 MB');
    expect(formatDuration(244.8)).toBe('4:05');
    expect(formatDuration(9)).toBe('0:09');
    expect(shellQuote('/a/b-c_d.e')).toBe('/a/b-c_d.e');
    expect(shellQuote("it's")).toBe("'it'\\''s'");
  });
});
