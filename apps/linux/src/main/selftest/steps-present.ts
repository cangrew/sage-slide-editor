// Presenting: audience and presenter windows, displays (Phase 8).
// This feature's self-test steps (see selftest/index.ts for where each group runs): the presenter
// part of SelfTest.swift. Both windows stay hidden, so nothing covers or moves onto the user's
// displays; the audience film is driven with seeks and the left arrow, which are synchronous.
import { nativeImage, type NativeImage } from 'electron';
import type { App } from '../app.ts';
import { presentationOf } from '../present/install.ts';
import type { PresentationController } from '../present/presentation.ts';
import { goToHold } from './steps-canvas.ts';
import { sleep, waitFor, type FeatureSteps, type SelfTestContext } from './runner.ts';
import { captureRetrying } from '../platform/capture.ts';

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const SNAPSHOT_WIDTH = 960;

const BYTES_PER_PIXEL = 4;
const CAPTURE_SETTLE_MS = 300;

/** Copies `src` (BGRA) into `dst` at (x, y), clipped to dst. */
function blit(dst: NativeImage, src: NativeImage, x: number, y: number): NativeImage {
  const d = dst.getSize(), s = src.getSize();
  const out = Buffer.from(dst.toBitmap()), from = src.toBitmap();
  const w = Math.min(s.width, d.width - x), h = Math.min(s.height, d.height - y);
  for (let row = 0; row < h; row++) {
    const at = ((y + row) * d.width + x) * BYTES_PER_PIXEL;
    from.copy(out, at, row * s.width * BYTES_PER_PIXEL, (row * s.width + w) * BYTES_PER_PIXEL);
  }
  return nativeImage.createFromBitmap(out, { width: d.width, height: d.height });
}

/**
 * The presenter window with its mirror's own snapshot drawn in (SelfTest.swift writeWindow): a
 * hidden window's capture holds an older frame of the embedded film.
 */
async function presenterImage(p: PresentationController): Promise<Buffer | undefined> {
  const pw = p.presenterWindow, mirror = p.mirrorFilm;
  if (!pw || pw.isDestroyed()) return undefined;
  // A hidden window paints only while it is being captured: the first capture wakes it, the
  // second gets the current frame.
  await captureRetrying(async () => pw.webContents.capturePage());
  await sleep(CAPTURE_SETTLE_MS);
  const img = await captureRetrying(async () => pw.webContents.capturePage());
  if (img.isEmpty()) return undefined;
  const r = await pw.webContents.executeJavaScript(
    "(() => { const r = document.querySelector('.pv-mirror')?.getBoundingClientRect(); return r ? [r.x, r.y, r.width, r.height, innerWidth] : null; })()",
  ) as [number, number, number, number, number] | null;
  const png = r && mirror ? await mirror.snapshot(SNAPSHOT_WIDTH) : undefined;
  if (!r || !png) return img.toPNG();
  const scale = img.getSize().width / r[4];
  const film = nativeImage.createFromBuffer(png).resize({ width: Math.round(r[2] * scale), height: Math.round(r[3] * scale) });
  return blit(img, film, Math.round(r[0] * scale), Math.round(r[1] * scale)).toPNG();
}

async function writeShots(p: PresentationController, ctx: SelfTestContext): Promise<void> {
  const window = await presenterImage(p);
  if (window) ctx.write('presenter.png', window);
  const audience = await p.audienceFilm?.snapshot(SNAPSHOT_WIDTH);
  if (audience) ctx.write('audience.png', audience);
  const s = p.state;
  const lines = [`t ${s.state.t}`, `position ${s.positionLabel}`, `current ${s.currentHold?.label ?? '-'}`, `next ${s.nextLabel}`, `notes ${s.notes}`];
  ctx.write('presenter.txt', lines.join('\n') + '\n');
}

function displayChecks(app: App, p: PresentationController, ctx: SelfTestContext): void {
  const displays = p.connectedDisplays;
  ctx.check(displays.length > 0 && !!p.placement, `present: displays listed (${displays.map((d) => d.name).join(', ')})`);
  const last = displays[displays.length - 1];
  const aw = p.audienceWindow, pw = p.presenterWindow;
  if (!last || !aw || !pw) return;
  const before = JSON.stringify([aw.getBounds(), pw.getBounds()]);
  p.chooseDisplay('audience', { id: last.id, name: last.name });
  ctx.check(p.placement?.audience === displays.length - 1 && app.store.state.present.audienceChoice?.id === last.id, 'present: the chosen audience display is used');
  ctx.check(JSON.stringify([aw.getBounds(), pw.getBounds()]) === before && !aw.isVisible() && !pw.isVisible(),
    'present: a display change in the self-test moves no window onto a real display');
  p.chooseDisplay('audience', null);
}

async function presenterStep(app: App, ctx: SelfTestContext): Promise<void> {
  const holds = app.store.state.document.holds;
  const p = presentationOf(app);
  if (holds.length < 4 || !p) return;
  // Present starts from the canvas time: wait for hold 1, then for both films to settle there.
  const h1 = holds[0]!.at;
  await goToHold(app, 1);
  await app.dispatch({ type: 'present.start', mode: 'present' });
  const ready = await waitFor(20, () =>
    !!p.audienceFilm?.info && !!p.mirrorFilm?.info && near(p.state.state.t, h1) && near(p.mirrorFilm.t, h1));
  ctx.check(ready && p.isPresenting && app.store.state.present.running, 'present: audience and presenter films booted');
  const audience = p.audienceFilm, mirror = p.mirrorFilm;
  if (!ready || !audience || !mirror) { p.end(); return; }

  const h2 = holds[1]!, h3 = holds[2]!;
  audience.seek(h3.at);
  const relayed = await waitFor(5, () => near(p.state.state.t, h3.at) && near(mirror.t, h3.at) && near(app.store.state.present.t, h3.at));
  ctx.check(relayed, `present: audience seek relayed to the presenter state and mirror (t=${p.state.state.t}, mirror ${mirror.t})`);
  const shown = app.store.state.present;
  ctx.check(shown.notes === (h3.notes ?? '') && p.state.notes === shown.notes, `present: notes are hold ${h3.index}'s`);
  ctx.check(shown.nextLabel === holds[3]!.label, `present: next is '${shown.nextLabel}'`);
  ctx.check(!app.store.state.playback.playing && near(app.store.state.playback.t, h1), 'present: the canvas stays where presenting started');

  ctx.check(p.press('left'), 'present: left arrow handled');
  const back = await waitFor(5, () => near(p.state.state.t, h2.at));
  ctx.check(back, `present: left arrow went back to hold ${h2.index} (t=${p.state.state.t})`);
  ctx.check(p.state.state.clockStart === undefined && app.store.state.present.clockStart === null, 'present: the clock waits for the first advance');
  audience.seek(h3.at);
  await waitFor(5, () => near(mirror.t, h3.at));
  await sleep(400);

  displayChecks(app, p, ctx);
  await writeShots(p, ctx);

  ctx.check(p.press('escape'), 'present: Esc handled');
  await waitFor(3, () => !app.views.has('presenter'));
  ctx.check(!p.isPresenting && !p.presenterWindow && !p.audienceWindow && !app.views.has('presenter') && !app.store.state.present.running,
    'present: Esc closed both windows');
  await waitFor(3, () => near(app.store.state.playback.t, h3.at));
  ctx.check(near(app.store.state.playback.t, h3.at) && !app.canvas.suspended, 'present: the canvas follows to where presenting ended');
}

export const presentSteps: FeatureSteps = {
  afterBoot: [['presenter', presenterStep]],
};
