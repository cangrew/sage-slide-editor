// Navigator thumbnails, the inspector's spine view and the transport (Phase 5).
// This feature's self-test steps (see selftest/index.ts for where each group runs).
import { navigatorSections } from '@sage/app-core/navigator';
import { thumbKey } from '../../shared/state/thumbs.ts';
import type { App } from '../app.ts';
import { sleep, waitFor, type FeatureSteps, type SelfTestContext } from './runner.ts';
import { goToHold } from './steps-canvas.ts';
import { captureRetrying } from '../platform/capture.ts';

const THUMBS_TIMEOUT_S = 120;

/** Every hold has a fresh thumbnail and nothing is rendering. */
export function allThumbnails(app: App): boolean {
  const s = app.store.state;
  const fresh = new Set(s.thumbs.fresh);
  return !s.thumbs.busy && s.document.holds.every((h) => fresh.has(thumbKey(h.at)) && !!s.thumbs.images[thumbKey(h.at)]);
}

/** Nothing asked for is pending and the renderer is idle. */
export function thumbnailsSettled(app: App): boolean {
  const t = app.store.state.thumbs;
  return t.pending === 0 && !t.busy;
}

/**
 * Thumbnails for every hold, without asking for them: opening a talk must render them all by
 * itself (rows that appeared before the film booted were once forgotten, and stayed blank).
 */
async function thumbnails(app: App, ctx: SelfTestContext): Promise<void> {
  const t0 = Date.now();
  const done = await waitFor(THUMBS_TIMEOUT_S, () => allThumbnails(app));
  const s = app.store.state;
  const th = s.thumbs;
  const line = `holds ${s.document.holds.length} rendered ${th.rendered} adopted ${th.adopted} fromDisk ${th.loadedFromDisk} in ${((Date.now() - t0) / 1000).toFixed(2)} s`;
  ctx.write('thumbs.txt', line + '\n');
  ctx.check(done, `all thumbnails generated (${line})`);
  const urls = s.document.holds.map((h) => th.images[thumbKey(h.at)]?.url ?? '');
  ctx.check(urls.every((u) => u.startsWith('sage-film://')), 'thumbnails reach the window as sage-film:// URLs');
  await goToHold(app, Math.min(5, s.document.holds.length));
  await sleep(800);
  await windowShot(app, ctx, 'window-thumbs.png');
  await navigator(app, ctx);
  await inspector(app, ctx);
}

const page = async (app: App, js: string): Promise<unknown> => app.window?.webContents.executeJavaScript(js, true);

async function windowShot(app: App, ctx: SelfTestContext, name: string): Promise<void> {
  const win = await captureRetrying(async () => app.window?.webContents.capturePage());
  if (win && !win.isEmpty()) ctx.write(name, win.toPNG());
}

/** The rows show every hold with its loaded thumbnail, follow the canvas, and fold by chapter. */
async function navigator(app: App, ctx: SelfTestContext): Promise<void> {
  const holds = app.store.state.document.holds;
  const loaded = async () => Number(await page(app, `[...document.querySelectorAll('.hold-row .thumb img')].filter((i) => i.complete && i.naturalWidth > 0).length`));
  const shown = await waitFor(10, async () => (await loaded()) === holds.length);
  ctx.check(shown, `navigator: every row shows its thumbnail (${await loaded()} of ${holds.length} images loaded)`);
  const sel = String(await page(app, `document.querySelector('.hold-row[aria-selected=true]')?.id ?? ''`));
  ctx.check(sel === `hold-row-${app.store.state.playback.selectedHold}`, `navigator: the canvas's hold is the selected row (${sel})`);
  const first = navigatorSections(holds, app.store.state.document.chapters)[0];
  if (!first) return;
  const rows = async () => Number(await page(app, `document.querySelectorAll('.hold-row').length`));
  await app.dispatch({ type: 'thumbs.setCollapsed', section: first.id, collapsed: true });
  const folded = await waitFor(5, async () => (await rows()) === holds.length - first.holds.length);
  await app.dispatch({ type: 'thumbs.setCollapsed', section: first.id, collapsed: false });
  const unfolded = await waitFor(5, async () => (await rows()) === holds.length);
  ctx.check(folded && unfolded, `navigator: collapsing '${first.title}' hid its ${first.holds.length} rows and expanding showed them again`);
  const hold = String(await page(app, `document.querySelector('.transport-hold')?.textContent ?? ''`));
  ctx.check(hold === `${app.store.state.playback.selectedHold} / ${holds.length}`, `transport: the hold label reads '${hold}'`);
}

/** The Beat and Chapter tabs show the canvas's beat from talk.json. */
async function inspector(app: App, ctx: SelfTestContext): Promise<void> {
  const s = app.store.state;
  const h = s.document.holds.find((x) => x.index === s.playback.selectedHold);
  const ref = h?.beat;
  if (!ref || s.document.talk?.kind !== 'beatFormat') return;
  const [chapterId, beatId] = ref.split('.');
  const chapter = s.thumbs.spine?.find((c) => c.id === chapterId);
  const beat = chapter?.beats.find((b) => b.id === beatId);
  const tab = (n: number) => page(app, `document.querySelectorAll('.inspector .tabs button')[${n}].click()`);
  const value = (id: string) => page(app, `document.querySelector('[data-id="inspector.${id}"]')?.value ?? null`);
  await tab(1);
  const label = await waitFor(5, async () => (await value('beat-label')) === beat?.label);
  const notes = await value('notes');
  ctx.check(label && notes === (beat?.notes ?? ''), `inspector: the Beat tab shows ${ref} ('${beat?.label}') with its notes`);
  const badge = String(await page(app, `document.querySelector('.insp-badge')?.textContent ?? ''`));
  ctx.check(badge === (beat?.hold === undefined ? 'Auto' : 'Explicit'), `inspector: the hold is marked ${badge}`);
  await sleep(300);
  await windowShot(app, ctx, 'window-inspector-beat.png');
  await tab(2);
  const chapterLabel = await waitFor(5, async () => (await value('chapter-label')) === chapter?.label);
  ctx.check(chapterLabel, `inspector: the Chapter tab shows ${chapterId} ('${chapter?.label}')`);
  await tab(0);
}

export const thumbsSteps: FeatureSteps = {
  afterBoot: [['thumbnails', (app, ctx) => thumbnails(app, ctx)]],
};

