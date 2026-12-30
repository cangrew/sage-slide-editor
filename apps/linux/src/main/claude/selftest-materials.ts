// Self-test, Materials tab (SelfTestClaude.swift materialsTab): a temp paper folder and package
// declared as a talk's materials (the fixture itself has none and is never written), listed into
// the window's navigator tab, previewed, and attached by a drop. Writes materials.png,
// window-materials.png, materials-preview.png (a PDF) and materials-image.png.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { loadMaterials } from '@sage/app-core/materials';
import type { App } from '../app.ts';
import { sleep, waitFor, type SelfTestContext } from '../selftest/runner.ts';
import { claudeOf } from './install.ts';
import type { ClaudeController } from './claude-controller.ts';
import { capturePane, clickTab, pageEval } from './selftest-helpers.ts';
import { captureRetrying } from '../platform/capture.ts';

const FILES: Record<string, string> = {
  'talk/talk.json': '{"format":"sage-talk/1","title":"T","materials":{"paper":"../paper","pdf":"../paper/main.pdf","package":"../UI-Program-Repair"},"chapters":[]}',
  'paper/main.tex': '\\section{Introduction}\n', 'paper/main.pdf': '%PDF-1.4\n', 'paper/sections/intro.tex': 'x', 'paper/sections/results.tex': 'x',
  'paper/figures/overview.pdf': 'x', 'paper/figures/rq1.png': 'x', 'paper/references.bib': 'x',
  'UI-Program-Repair/README.md': '# package\n', 'UI-Program-Repair/derived/outcomes.csv': 'bug,tool,outcome\n',
  'UI-Program-Repair/patches/ChatRepair/114.diff': 'x', 'UI-Program-Repair/.git/HEAD': 'x',
};

/** Real bytes for the previews: a PDF printed from the talk window and the talk's own logo. */
async function realFiles(app: App, base: string, source: string): Promise<void> {
  const pdf = await app.window?.webContents.printToPDF({ pageSize: 'A4' });
  if (pdf) writeFileSync(join(base, 'paper/main.pdf'), pdf);
  const logo = join(source, 'assets/sage.png');
  if (existsSync(logo)) copyFileSync(logo, join(base, 'paper/figures/rq1.png'));
}

export async function materialsStep(app: App, ctx: SelfTestContext, source: string): Promise<void> {
  const claude = claudeOf(app);
  if (!claude || app.store.state.document.talk?.kind !== 'beatFormat') return;
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'sage-selftest-materials-')));
  const saved = claude.listedMaterials;
  try {
    for (const [rel, text] of Object.entries(FILES)) {
      mkdirSync(dirname(join(base, rel)), { recursive: true });
      writeFileSync(join(base, rel), text);
    }
    await realFiles(app, base, source);
    await listed(app, ctx, claude, base);
    await previews(app, ctx, claude, base);
    dropped(ctx, claude, base);
  } finally {
    claude.closePreview();
    claude.setMaterials(saved);
    await clickTab(app, '.navigator-pane', 'Beats').catch(() => false);
    rmSync(base, { recursive: true, force: true });
  }
}

async function listed(app: App, ctx: SelfTestContext, claude: ClaudeController, base: string): Promise<void> {
  const entries = loadMaterials(join(base, 'talk'));
  const names = (key: string) => entries.find((e) => e.key === key)?.items.map((i) => i.name).join(',');
  ctx.check(entries.map((e) => e.key).join(',') === 'package,paper,pdf' && names('paper') === 'figures,sections,main.pdf,main.tex,references.bib'
    && names('package') === 'derived,patches,README.md',
  `materials: three entries listed, folders first, .git skipped (${entries.map((e) => `${e.key}:${e.items.length}`).join(' ')})`);
  claude.setMaterials([...entries, { key: 'slides', path: '../slides.key', absolutePath: join(base, 'slides.key'), exists: false, isDirectory: false, items: [], omitted: 0 }]);
  await clickTab(app, '.navigator-pane', 'Materials');
  // Open the paper's figures folder, as a click on its disclosure does.
  await waitFor(3, () => pageEval(app, `!!document.querySelector('.materials [aria-label="figures"]')`));
  await pageEval(app, `document.querySelector('.materials [aria-label="figures"] .disclosure')?.click()`);
  const shows = await waitFor(3, () => pageEval(app,
    `(() => { const t = document.querySelector('.navigator-pane .materials')?.textContent ?? ''; return ['Package', 'Paper', 'Pdf', 'derived', 'rq1.png', 'Not found: ../slides.key'].every((s) => t.includes(s)); })()`));
  ctx.check(shows, 'materials: the tab shows the entries, an opened folder and a missing path');
  await sleep(400);
  await capturePane(app, ctx, '.navigator-pane', 'materials.png');
  const win = await captureRetrying(async () => app.window?.webContents.capturePage());
  if (win && !win.isEmpty()) ctx.write('window-materials.png', win.toPNG());
}

async function previews(app: App, ctx: SelfTestContext, claude: ClaudeController, base: string): Promise<void> {
  claude.showPreview(join(base, 'paper/main.tex'));
  const text = await waitFor(3, () => pageEval(app, `document.querySelector('.preview-text')?.textContent?.startsWith('\\\\section{Introduction}') === true`));
  ctx.check(text, 'materials: a text file previews as text');
  claude.showPreview(join(base, 'paper/figures/rq1.png'));
  const image = await waitFor(5, () => pageEval(app, `(() => { const i = document.querySelector('.preview-image'); return !!i && i.complete && i.naturalWidth > 0; })()`));
  ctx.check(image, 'materials: an image previews through sage-film://');
  await sleep(200);
  const img = await captureRetrying(async () => app.window?.webContents.capturePage());
  if (img && !img.isEmpty()) ctx.write('materials-image.png', img.toPNG());
  claude.showPreview(join(base, 'paper/main.pdf'));
  const pdf = await waitFor(5, () => pageEval(app, `!!document.querySelector('iframe.preview-pdf')?.src.startsWith('sage-film://')`));
  ctx.check(pdf && app.store.state.claude.preview?.kind === 'pdf', 'materials: a PDF previews in the PDF viewer');
  await sleep(1500);
  const win = await captureRetrying(async () => app.window?.webContents.capturePage());
  if (win && !win.isEmpty()) ctx.write('materials-preview.png', win.toPNG());
  let refused = false;
  try { claude.showPreview('/etc/passwd'); } catch { refused = true; }
  ctx.check(refused, 'materials: a path the tab does not list is refused');
  claude.closePreview();
}

/** What a drop of main.tex on the Claude pane does (the drop handler sends claude.attach). */
function dropped(ctx: SelfTestContext, claude: ClaudeController, base: string): void {
  const tex = join(base, 'paper/main.tex');
  const chat = claude.chat;
  chat.attach(tex);
  // Absolute, or relative to the open talk when that is shorter.
  const at = chat.state.attachmentBase;
  const resolved = chat.state.attachments.map((p) => (p.startsWith('/') || !at ? p : resolve(at, p)));
  ctx.check(resolved.join(',') === tex, `materials: a dropped file is attached by path (${chat.state.attachments.join(', ')})`);
  for (const p of chat.state.attachments) chat.detach(p);
}
