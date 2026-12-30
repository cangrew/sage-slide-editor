// Self-test: boot, the hold list, canvas snapshots, and the external-edit round trip
// (SelfTest.swift runSteps and roundTrip).
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { navigatorSections } from '@sage/app-core/navigator';
import type { App } from '../app.ts';
import { sleep, waitFor, type SelfTestContext } from './runner.ts';
import { thumbnailsSettled } from './steps-thumbs.ts';
import { captureRetrying } from '../platform/capture.ts';

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

export async function canvasCall(app: App, body: string, args: Record<string, unknown> = {}): Promise<unknown> {
  return app.canvas.filmHost?.call(body, args);
}

export async function shot(app: App, ctx: SelfTestContext, name: string): Promise<void> {
  const png = await app.canvas.filmHost?.snapshot(960);
  if (png) ctx.write(name, png);
}

/** Selects hold `index` and waits until the canvas is there. */
export async function goToHold(app: App, index: number): Promise<boolean> {
  const h = app.store.state.document.holds.find((x) => x.index === index);
  if (!h) return false;
  app.canvas.selectHold(index);
  return waitFor(5, () => near(app.store.state.playback.t, h.at));
}

export function booted(app: App, root?: string): boolean {
  const s = app.store.state;
  return !!app.canvas.filmHost?.info && s.document.holds.length > 0 && (root === undefined || s.document.talk?.root === root);
}

/** A temp copy of a talk without its build and app state; removed by the returned function. */
export function tempCopy(source: string, label: string): { copy: string; remove: () => void } {
  const base = mkdtempSync(join(tmpdir(), `sage-selftest-${label}-`));
  const copy = join(base, 'talk');
  cpSync(source, copy, { recursive: true });
  rmSync(join(copy, '.sage'), { recursive: true, force: true });
  rmSync(join(copy, 'build'), { recursive: true, force: true });
  return { copy, remove: () => rmSync(base, { recursive: true, force: true }) };
}

/** The talk's source files (build/ and .sage/ left out), by relative path. */
export function sources(root: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const abs = join(dir, name), rel = relative(root, abs);
      if (rel === 'build' || rel === '.sage') continue;
      if (statSync(abs).isDirectory()) walk(abs);
      else out.set(rel, readFileSync(abs));
    }
  };
  walk(root);
  return out;
}

export async function bootStep(app: App, ctx: SelfTestContext): Promise<void> {
  const ok = await waitFor(60, () => booted(app));
  const s = app.store.state;
  ctx.check(ok, `talk opened and the engine booted (error: ${s.error ?? 'none'})`);
  if (!ok || !s.document.talk) return;
  const legacy = s.document.talk.kind === 'legacy';
  ctx.check(legacy || app.sidecar.running, 'beat-format talks open through the sidecar');
  const holds = s.document.holds;
  const sections = navigatorSections(holds, s.document.chapters);
  const lines = [
    ...holds.map((h) => `${h.index} ${h.at.toFixed(1)} ${h.chapter ?? '-'} | ${h.label}${h.backup ? ' [backup]' : ''} | notes ${h.notes?.length ?? 0} chars`),
    '', 'sections:',
    ...sections.map((x) => `${x.title}${x.dark ? ' (dark)' : ''}${x.isBackup ? ' (backups)' : ''}: ${x.holds.map((h) => h.index).join(' ')}`),
  ];
  ctx.write('holds.txt', lines.join('\n') + '\n');
  ctx.check(legacy || holds.every((h) => !!h.notes), 'every hold has notes');

  for (const n of [1, 4, 8]) {
    if (n > holds.length) continue;
    await goToHold(app, n);
    await sleep(300);
    await shot(app, ctx, `canvas-${n}.png`);
  }
  await goToHold(app, Math.min(5, holds.length));
  await sleep(500);
  const win = await captureRetrying(async () => app.window?.webContents.capturePage());
  if (win && !win.isEmpty()) ctx.write('window.png', win.toPNG());
}

export async function roundTripStep(app: App, ctx: SelfTestContext): Promise<void> {
  const src = app.store.state.document.talk?.root;
  if (!src) return;
  const { copy, remove } = tempCopy(src, 'roundtrip');
  const log: string[] = [];
  try {
    await app.openPath(copy);
    const opened = await waitFor(60, () => booted(app) && app.store.state.document.holds.length >= 2 && app.store.state.document.talk?.root.endsWith('/talk') === true);
    ctx.check(opened, 'round trip: temp copy opened');
    if (!opened) return;
    app.thumbnails?.requestAll();
    await waitFor(120, () => thumbnailsSettled(app));
    const before = { rendered: app.store.state.thumbs.rendered, adopted: app.store.state.thumbs.adopted };
    const target = app.store.state.document.holds[1]!.at;
    app.canvas.scrub(target);
    await waitFor(5, () => near(app.store.state.playback.t, target));
    const readyBefore = app.canvas.filmHost!.readyCount;
    log.push(`seeked to ${target}, t=${app.store.state.playback.t}`);

    const scene = join(copy, 'scenes/line.html');
    const text = readFileSync(scene, 'utf8');
    const old = 'Fifteen years of automated program repair';
    if (!ctx.check(text.includes(old), 'round trip: scene text found')) return;
    const marker = `Selftest edit ${1000 + Math.floor(Math.random() * 9000)}`;
    const t0 = Date.now();
    writeFileSync(scene, text.replace(old, marker));
    const reloaded = await waitFor(30, () => app.canvas.filmHost!.readyCount > readyBefore);
    log.push(`reload after ${Date.now() - t0} ms, status: ${app.store.state.status ?? '-'}`);
    ctx.check(reloaded, 'round trip: canvas reloaded after the external edit');
    await sleep(300);
    const shows = await canvasCall(app, "return document.querySelector('.stage').textContent.includes(m)", { m: marker });
    const t = app.canvas.filmHost!.t;
    log.push(`t after reload ${t}, shows edit ${String(shows)}`);
    log.push(`build/index.html has the edit: ${readFileSync(join(copy, 'build/index.html'), 'utf8').includes(marker)}`);
    ctx.check(near(t, target), `round trip: canvas came back at t=${target} (got ${t})`);
    ctx.check(shows === true, 'round trip: canvas shows the edited text');
    await shot(app, ctx, 'canvas-after-edit.png');

    app.thumbnails?.requestAll();
    const thumbs = await waitFor(120, () => thumbnailsSettled(app));
    const th = app.store.state.thumbs, n = app.store.state.document.holds.length;
    const rendered = th.rendered - before.rendered, adopted = th.adopted - before.adopted;
    log.push(`after the rebuild: ${rendered} thumbnails re-rendered, ${adopted} adopted unchanged`);
    ctx.check(thumbs && rendered > 0 && rendered < Math.floor(n / 2) && rendered + adopted === n,
      `round trip: only changed thumbnails re-rendered (${rendered} of ${n})`);
  } finally {
    ctx.write('roundtrip.txt', log.join('\n') + '\n');
    remove();
  }
}
