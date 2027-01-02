// talk-render.ts — validator checks that need a real browser (`talkc validate --render`).
//
//   ghost-visible (error)   a `data-a` element is visible at a hold although no motion call
//                           has touched it before that hold (PLAN 3.1, the second ghost
//                           clause). Typical causes: a later beat's first opacity animation
//                           starts from a visible keyframe and fills backwards, or a theme
//                           rule overrides `[data-a] { opacity: 0 }`.
//   connector-stale (warning) a connector path's d no longer meets its elements: it differs
//                           from the route SageCanvas.wires.routeOf draws for it now (an element
//                           was moved or resized by hand). d is compared token by token, so it must
//                           use absolute M, L and C commands, as routeOf writes it. Each connector is
//                           judged once, at the first hold of the chapter whose scene holds it (the
//                           layers file's with the first chapter), with every transform animation
//                           under the stage cancelled so all of it is at rest. Uses canvas.js from
//                           the engine folder; skipped when it is missing.
//   connector-check-skipped (warning) canvas.js threw, or the page took window.SageCanvas first.
//
// At each hold the page is seeked (@sage/render), every `[data-a]` element under the stage
// whose effective opacity (own times every ancestor's) exceeds 0.05, that is displayed and
// not visibility:hidden, and whose box overlaps the stage, is collected by its elementKey; the
// recorder says which elements motion touched before that hold. @sage/render is imported
// lazily, so nothing else in core loads Playwright.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compileTalk, defaultEngineDir } from './compile.ts';
import { diag, type Diagnostic } from './diagnostics.ts';
import { sceneElements } from './html.ts';
import type { LoadedTalk, SourceFile } from './load.ts';
import { publishTalk } from './publish.ts';
import { recordTalk, type Recording } from './record.ts';

const EPS = 1e-6;
export const GHOST_OPACITY = 0.05;

/** What the check needs from a film (an @sage/render Film satisfies it). */
export interface FrameProbe {
  holds(): { index: number; at: number; label: string; id?: string }[];
  seek(t: number): Promise<void>;
  evaluate<R, A>(fn: (arg: A) => R | Promise<R>, arg: A): Promise<R>;
}

export interface VisibleElement { key: string; id: string | null; opacity: number }

/** Runs in the page: visible [data-a] elements, addressed like record.ts's elementKey. */
function visibleDataA(min: number): VisibleElement[] {
  const stage = document.querySelector('.stage');
  if (!stage) return [];
  const sr = stage.getBoundingClientRect();
  const key = (el: Element) => {
    const parts: string[] = [];
    for (let e: Element | null = el; e && e !== stage; e = e.parentElement) {
      if (e.id) return ['#' + e.id, ...parts].join('/');
      const p: Element | null = e.parentElement;
      parts.unshift(String(p ? Array.prototype.indexOf.call(p.children, e) : 0));
    }
    return ['', ...parts].join('/');
  };
  const out: VisibleElement[] = [];
  for (const el of stage.querySelectorAll('[data-a]')) {
    if (getComputedStyle(el).visibility === 'hidden') continue;
    let op = 1, shown = true;
    for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none') { shown = false; break; }
      op *= parseFloat(cs.opacity);
    }
    if (!shown || op <= min) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0 || r.right <= sr.left || r.left >= sr.right || r.bottom <= sr.top || r.top >= sr.bottom) continue;
    out.push({ key: key(el), id: el.id || null, opacity: Math.round(op * 1000) / 1000 });
  }
  return out;
}

/** Earliest motion-call start per element key. */
export function firstTouch(rec: Recording): Map<string, number> {
  const m = new Map<string, number>();
  for (const b of rec.beats.values()) for (const c of b.calls) for (const i of c.targets) {
    const k = rec.elements[i]?.key;
    if (k !== undefined && !(c.start >= (m.get(k) ?? Infinity))) m.set(k, c.start);
  }
  return m;
}

type IdLocation = { file: string; text: string; offset: number };

/** Where each id lives in the sources (its first element), for a precise location. */
function idLocations(talk: LoadedTalk): Map<string, IdLocation> {
  const where = new Map<string, IdLocation>();
  const files = [talk.layers, ...talk.chapters.map((c) => c.scene), talk.publicChapter?.scene ?? null];
  for (const f of files) if (f) for (const el of sceneElements(f.text)) if (el.id && !where.has(el.id)) where.set(el.id, { file: f.path, text: f.text, offset: el.loc.startOffset });
  return where;
}

/** The ghost-visible check against a loaded film. One diagnostic per element (its first hold). */
export async function ghostVisible(talk: LoadedTalk, rec: Recording, film: FrameProbe): Promise<Diagnostic[]> {
  const touch = firstTouch(rec);
  const D: (Diagnostic & { holds: number })[] = [];
  const seen = new Map<string, Diagnostic & { holds: number }>();
  const where = idLocations(talk);
  for (const h of film.holds()) {
    await film.seek(h.at);
    for (const v of await film.evaluate(visibleDataA, GHOST_OPACITY)) {
      if ((touch.get(v.key) ?? Infinity) < h.at - EPS) continue;
      const prev = seen.get(v.key);
      if (prev) { prev.holds++; continue; }
      const name = v.id ? `#${v.id}` : `the data-a element at ${v.key || '(stage)'}`;
      const d = Object.assign(diag('ghost-visible', 'error', `${name} is visible at hold ${h.index} "${h.label}" (t=${h.at}, opacity ${v.opacity}) but no beat has brought it in yet`, { ...(v.id ? where.get(v.id) ?? {} : {}), ...(h.id ? { beat: h.id } : {}) }), { holds: 1 });
      seen.set(v.key, d);
      D.push(d);
    }
  }
  return D.map(({ holds, ...d }) => (holds > 1 ? { ...d, message: `${d.message}; visible at ${holds} holds` } : d));
}

/** How far (a connector's user units) a number in d may sit from its route before it counts as stale. */
export const STALE_TOLERANCE = 0.5;

export interface StaleWire { key: string; id: string | null; d: string; route: string; isStale: boolean }

/** The longest d or route a connector-stale message quotes. */
export const WIRE_TEXT_MAX = 120;

/** d or a route for a one-line message: whitespace collapsed, cut to WIRE_TEXT_MAX with an ellipsis. */
export function wireText(s: string): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > WIRE_TEXT_MAX ? `${t.slice(0, WIRE_TEXT_MAX - 1)}\u2026` : t;
}

/**
 * Runs in the page (with SageCanvas loaded): cancels every animation under the stage with a transform
 * keyframe (the next seek revives it), so the connectors and their elements are at rest, then returns the
 * rendered connectors inside one of the root ids (all of them for null), each with its d, its route and
 * whether they differ.
 */
function staleWires({ tolerance, roots }: { tolerance: number; roots: string[] | null }): StaleWire[] {
  const stage = document.querySelector('.stage');
  const wires = (window as unknown as { SageCanvas?: { wires: { routeOf(p: SVGPathElement): string | null } } }).SageCanvas?.wires;
  if (!stage || !wires) return [];
  const tokens = (d: string) => d.match(/[a-df-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
  const same = (a: string, b: string) => {
    const x = tokens(a), y = tokens(b);
    return x.length === y.length && x.every((t, i) => (/^[a-z]$/i.test(t) ? t === y[i] : Math.abs(+t - +y[i]!) <= tolerance));
  };
  const key = (el: Element) => {
    const parts: string[] = [];
    for (let e: Element | null = el; e && e !== stage; e = e.parentElement) {
      if (e.id) return ['#' + e.id, ...parts].join('/');
      const p: Element | null = e.parentElement;
      parts.unshift(String(p ? Array.prototype.indexOf.call(p.children, e) : 0));
    }
    return ['', ...parts].join('/');
  };
  for (const a of stage.getAnimations({ subtree: true })) if ((a.effect as KeyframeEffect | null)?.getKeyframes().some((k) => 'transform' in k)) a.cancel();
  const inRoots = (el: Element) => {
    if (roots === null) return true;
    for (let e: Element | null = el; e && e !== stage; e = e.parentElement) if (roots.includes(e.id)) return true;
    return false;
  };
  const out: StaleWire[] = [];
  for (const p of stage.querySelectorAll<SVGPathElement>('path[data-from], path[data-to]')) {
    if (!inRoots(p)) continue;
    const route = wires.routeOf(p), d = p.getAttribute('d') ?? '';
    if (route !== null) out.push({ key: key(p), id: p.id || null, d, route, isStale: !same(d, route) });
  }
  return out;
}

/** canvas.js from the engine folder, or null when it is missing. */
export function canvasSource(engineDir: string = defaultEngineDir()): string | null {
  const file = path.join(engineDir, 'canvas.js');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

/** Loads canvas.js into the film; why the connector check cannot run, or null when SageCanvas.wires is ready. */
async function loadCanvas(film: FrameProbe, canvas: string): Promise<string | null> {
  try {
    const ok = await film.evaluate((src) => {
      (0, eval)(src);
      return typeof (window as unknown as { SageCanvas?: { wires?: { routeOf?: unknown } } }).SageCanvas?.wires?.routeOf === 'function';
    }, canvas);
    return ok ? null : 'the page already defines window.SageCanvas (an element id or a lib), so canvas.js did not load';
  } catch (e) {
    return `canvas.js threw in the browser: ${String(e instanceof Error ? e.message : e).split('\n')[0]}`;
  }
}

/** The ids of a scene file's top-level elements. */
const rootIds = (f: SourceFile | null): string[] => (f ? sceneElements(f.text).flatMap((e) => (e.parent === -1 && e.id ? [e.id] : [])) : []);

/**
 * The connector-stale check: loads canvas.js into the film, then judges each chapter's connectors at its
 * first hold (the layers file's with the first chapter's), and any left over (under a root without an id)
 * at the first hold. One warning per connector.
 */
export async function connectorStale(talk: LoadedTalk, film: FrameProbe, canvas: string): Promise<Diagnostic[]> {
  const skipped = await loadCanvas(film, canvas);
  if (skipped !== null) return [diag('connector-check-skipped', 'warning', `connectors were not checked: ${skipped}`)];
  const where = idLocations(talk), seen = new Set<string>(), D: Diagnostic[] = [];
  const holds = film.holds();
  const passes = [
    ...talk.chapters.map((c, i) => ({ hold: holds.find((x) => x.id?.startsWith(`${c.id}.`)), roots: [...(i === 0 ? rootIds(talk.layers) : []), ...rootIds(c.scene)] })),
    { hold: holds[0], roots: null },
  ];
  for (const { hold, roots } of passes) {
    if (!hold) continue;
    await film.seek(hold.at);
    for (const w of await film.evaluate(staleWires, { tolerance: STALE_TOLERANCE, roots })) {
      if (seen.has(w.key)) continue;
      seen.add(w.key);
      if (!w.isStale) continue;
      const name = w.id ? `#${w.id}` : `the connector at ${w.key || '(stage)'}`;
      D.push(diag('connector-stale', 'warning', `${name} no longer meets its elements: d is "${wireText(w.d)}", its route is "${wireText(w.route)}"`, { ...(w.id ? where.get(w.id) ?? {} : {}), ...(roots && hold.id ? { beat: hold.id } : {}) }));
    }
  }
  return D;
}

export interface RenderValidateOptions { public?: boolean }

/**
 * Build the talk (or its public file) into a temporary folder, open it in headless Chromium and
 * run the browser checks. Build failures come back as their diagnostics.
 */
export async function validateRendered(talk: LoadedTalk, opts: RenderValidateOptions = {}): Promise<Diagnostic[]> {
  if (!talk.spine || !talk.dir) return [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'talkc-render-'));
  try {
    let html: string;
    if (opts.public) {
      const r = publishTalk(talk.dir, { outDir: tmp, slug: 'public' });
      if (!r.ok) return r.diagnostics.filter((d) => d.severity === 'error');
      html = r.outFile!;
    } else {
      const r = compileTalk(talk.dir, { outDir: tmp });
      if (!r.ok) return r.diagnostics;
      html = r.outFile!;
    }
    const rec = recordTalk(talk, opts);
    const { openFilm } = await import('@sage/render');
    const film = await openFilm(html);
    try {
      const D = await ghostVisible(talk, rec, film);
      const canvas = canvasSource();
      if (canvas !== null) D.push(...(await connectorStale(talk, film, canvas)));
      for (const e of film.errors()) D.push(diag('render-page-error', 'error', `the film threw in the browser: ${e.split('\n')[0]}`, {}));
      return D;
    } finally { await film.close(); }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
