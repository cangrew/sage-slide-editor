// build/compose.ts: talk.compose intents turned into exact EditParams (A7). Pure over a loaded talk,
// so the GUI (over RPC, made 'app') and Claude's tools (in process, made 'claude') emit the same bytes.
// An insert's setBuilds steps carry the beat's builds as composed: apply the op before the next compose.
import {
  EditError, applyPatches, defaultArrow, defaultBox, fitImage, insertElement, insertLifetimeOps, insertSvgElement, loadTalk, newElementId, sceneElements,
  type InsertSvgArgs, type LoadedTalk, type MadeBy, type PrimitiveBox, type SourceFile,
} from '@sage/core';
import { takenIds } from '../edit.ts';
import {
  ErrorCode, RpcError, elementId, type ArrowPoint, type ComposeInsertIntent, type ComposeIntent, type ComposeResult, type LeafEditOps, type LeafEditParams,
} from '../protocol.ts';

/** made is written as data-made (default 'app'); rand, in [0, 1), picks where the id search starts. */
export interface ComposeOptions { made?: MadeBy; rand?: () => number }

type InsertArgs = LeafEditOps['insertElement'];
const round = (v: number) => Math.round(v * 100) / 100 || 0;
const defined = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

/** Runs a placement helper, whose plain Errors are bad intents. */
function placed<T>(fn: () => T): T {
  try { return fn(); } catch (e) { throw e instanceof EditError ? e : new EditError('bad-intent', (e as Error).message); }
}

/** The scene file of the beat's chapter; a chapter with no scene (backup) is refused. */
function beatScene(talk: LoadedTalk, beat: string): SourceFile {
  const chapter = beat.slice(0, Math.max(0, beat.indexOf('.')));
  const c = [...talk.chapters, ...(talk.publicChapter ? [talk.publicChapter] : [])].find((x) => x.id === chapter);
  if (!c) throw new EditError('no-beat', `no beat "${beat}"`);
  if (!c.scene) throw new EditError('no-scene', `chapter "${chapter}" has no scene to insert into`);
  return c.scene;
}

/** The wanted .scene root of the beat's scene, checked, or its only one when none is named. */
function sceneRoot(scene: SourceFile, wanted?: string): string {
  const roots = sceneElements(scene.text).filter((e) => e.id && (e.attrs.get('class') ?? '').split(/\s+/).includes('scene')).map((e) => e.id!);
  if (wanted !== undefined) {
    if (!roots.includes(wanted)) throw new EditError('no-root', `#${wanted} is not a .scene root of ${scene.path}`);
    return wanted;
  }
  if (roots.length !== 1) throw new EditError('no-root', `${scene.path} has ${roots.length} .scene roots; name the root`);
  return roots[0]!;
}

const centreAt = (b: PrimitiveBox, at?: ArrowPoint): PrimitiveBox => (at ? { ...b, x: round(at.x - b.w / 2), y: round(at.y - b.h / 2) } : b);

/** The box, or for an arrow its endpoints: given, fitted to an image's natural size, or the default centred at `at`. */
function geometry(i: ComposeInsertIntent): Pick<InsertArgs, 'box' | 'arrow'> {
  if (i.kind !== 'arrow') {
    if (i.box) return { box: i.box };
    const base = i.kind === 'image' && i.natural ? fitImage(i.natural.w, i.natural.h) : defaultBox(i.kind);
    return { box: centreAt(base, i.at) };
  }
  if (!i.from !== !i.to) throw new EditError('bad-intent', 'an arrow takes from and to together');
  const d = defaultArrow();
  const dx = i.at ? i.at.x - (d.from.x + d.to.x) / 2 : 0, dy = i.at ? i.at.y - d.from.y : 0;
  const shift = (p: ArrowPoint) => ({ x: round(p.x + dx), y: round(p.y + dy) });
  return { arrow: { from: i.from ?? shift(d.from), to: i.to ?? shift(d.to), ...defined({ head: i.head }) } };
}

/** A fresh id under root, refused with bad-id when it is longer than the wire carries. */
function freshId(talk: LoadedTalk, root: string, kind: ComposeIntent['kind'], rand?: () => number): string {
  const id = placed(() => newElementId(root, kind, takenIds(talk), rand));
  if (!elementId(id)) throw new EditError('bad-id', `"${id}" is longer than an element id may be; use a shorter root`);
  return id;
}

function insert(talk: LoadedTalk, i: ComposeInsertIntent, made: MadeBy, rand?: () => number): ComposeResult {
  const scene = beatScene(talk, i.beat);
  const root = sceneRoot(scene, i.root);
  const id = freshId(talk, root, i.kind, rand);
  const args: InsertArgs = { kind: i.kind, root, id, ...placed(() => geometry(i)), ...defined({ text: i.text, src: i.src, alt: i.alt }), made };
  insertElement(scene, args); // refuses here what talk.edit would (a missing or unsafe src, a bad box)
  // core's setBuilds steps are plain JSON; the talk.edit checker checks them as BuildStepArgs
  const ops = [{ op: 'insertElement' as const, args }, ...insertLifetimeOps(talk.raw, i.beat, id) as LeafEditParams[]];
  return { op: { op: 'batch', args: { title: `Insert ${i.kind}`, ops } }, ids: [id] };
}

type End = 'from' | 'to';
/**
 * A connector drawn between elements (C5.8's connect message plus its beat): at least one end attached, d in
 * stage px. It goes in the <root>-x-wires layer and enters at `beat` like an insert; route defaults to straight.
 */
export interface ComposeConnectIntent {
  intent: 'connect'; beat: string; root: string; from?: string; to?: string;
  anchors: { from?: string; to?: string }; d: string; heads: readonly End[]; route?: string;
}

const LAYER_STYLE = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:5';
const WIRE_STROKE = 2, HEAD_LEN = 12, WIRE_IDS = 0x10000;
const ABSOLUTE_ROUTE = /^\s*M[\d\s.,eE+-]*(?:[LC][\d\s.,eE+-]*)*$/;
const headId = (wire: string, end: End) => `${wire}-head-${end}`;
// The wire anchor grammar (engine wires.parseAnchor, the canvas connect message): a name or an x,y fraction pair.
const FRACTION = String.raw`(?:0(?:\.\d+)?|1(?:\.0+)?|\.\d+)`;
const ANCHOR = new RegExp(`^(?:auto|center|top|right|bottom|left|(?:top|bottom)-(?:left|right)|${FRACTION}\\s*,\\s*${FRACTION})$`);

/** Refuses as bad-intent what Claude's in-process path could pass: bad heads or anchors, no attached end, a self loop. */
function checkConnect(i: ComposeConnectIntent): void {
  const bad = (m: string): never => { throw new EditError('bad-intent', m); };
  const { heads, anchors } = i;
  if (!Array.isArray(heads) || heads.some((e) => e !== 'from' && e !== 'to') || new Set(heads).size !== heads.length) bad('heads must be distinct ends, from or to');
  if (typeof anchors !== 'object' || anchors === null) bad('anchors must be an object');
  const badAnchor = (['from', 'to'] as const).find((e) => anchors[e] !== undefined && (typeof anchors[e] !== 'string' || !ANCHOR.test(anchors[e])));
  if (badAnchor) bad(`the ${badAnchor} anchor must be auto, a named anchor or an x,y fraction pair`);
  if (i.from === undefined && i.to === undefined) bad('a connector needs at least one attached end; place a free arrow instead');
  if (i.from === i.to) bad('a connector cannot join an element to itself');
}

/** The ids a connector may attach to: the scene's elements but the root, the wire layer, and wires and heads. */
function targets(scene: SourceFile, root: string, layer: string): Set<string> {
  const wired = (e: ReturnType<typeof sceneElements>[number]) => ['data-from', 'data-to', 'data-head-of'].some((a) => e.attrs.has(a));
  return new Set(sceneElements(scene.text).flatMap((e) => (e.id && e.id !== root && e.id !== layer && !wired(e) ? [e.id] : [])));
}

/** A wire id under root free in every scene, with its head ids free too; rand picks where the search starts. */
function freshWireId(talk: LoadedTalk, root: string, heads: readonly End[], rand: () => number = Math.random): string {
  const taken = takenIds(talk), start = Math.floor(rand() * WIRE_IDS);
  for (let i = 0; i < WIRE_IDS; i++) {
    const id = `${root}-x-wire-${((start + i) % WIRE_IDS).toString(16).padStart(4, '0')}`;
    if (![id, ...heads.map((e) => headId(id, e))].some((x) => taken.has(x))) {
      if (!heads.every((e) => elementId(headId(id, e))) || !elementId(id)) throw new EditError('bad-id', `"${id}" is longer than an element id may be; use a shorter root`);
      return id;
    }
  }
  throw new EditError('bad-id', `no free id left for ${root}-x-wire`);
}

/** The head triangle's d at one end of an absolute M, L and C route, pointing along the route's end tangent. */
function headD(d: string, end: End): string {
  if (!ABSOLUTE_ROUTE.test(d)) throw new EditError('bad-intent', 'a connector with heads needs a route of absolute M, L and C commands');
  const n = (d.match(/[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?/g) ?? []).map(Number);
  const pts = Array.from({ length: n.length >> 1 }, (_, i) => ({ x: n[2 * i]!, y: n[2 * i + 1]! }));
  const [tip, inward] = end === 'to' ? [pts.at(-1), pts.slice(0, -1).reverse()] : [pts[0], pts.slice(1)];
  const prev = tip && inward.find((p) => p.x !== tip.x || p.y !== tip.y); // a zero-length handle has no direction of its own
  const len = tip && prev ? Math.hypot(tip.x - prev.x, tip.y - prev.y) : 0;
  if (!tip || !prev || !(len > 0)) throw new EditError('bad-intent', `the route has no direction at its ${end} end`);
  const ux = (tip.x - prev.x) / len, uy = (tip.y - prev.y) / len, bx = tip.x - ux * HEAD_LEN, by = tip.y - uy * HEAD_LEN, half = HEAD_LEN / 2;
  const corners = [[tip.x, tip.y], [bx - uy * half, by + ux * half], [bx + uy * half, by - ux * half]];
  return `${corners.map(([x, y], i) => `${i ? 'L' : 'M'}${round(x!)} ${round(y!)}`).join(' ')} Z`;
}

/** Folds the insertSvgElement steps over the scene, so each is refused here as talk.edit would refuse it. */
function checkSteps(scene: SourceFile, steps: readonly InsertSvgArgs[]): void {
  steps.reduce((s, a) => ({ ...s, text: applyPatches(s.text, insertSvgElement(s, a).patches, s.path) }), scene);
}

type LifetimeOp = ReturnType<typeof insertLifetimeOps>[number];
/** The path's lifetime retargeted at the path and its heads together, so a head never shows outside it. */
function lifetimeOf(ops: readonly LifetimeOp[], ids: readonly string[]): LifetimeOp[] {
  const sel = ids.map((x) => `#${x}`).join(', ');
  return ops.map((o) => ({ ...o, args: { ...o.args, builds: (o.args.builds ?? []).map((b, k, all) => (k === all.length - 1 ? { ...(b as object), sel } : b)) } }));
}

/** The wire-layer steps for one connector: the layer if absent, the path, its heads; then the path's lifetime. */
function connect(talk: LoadedTalk, i: ComposeConnectIntent, made: MadeBy, rand?: () => number): ComposeResult {
  checkConnect(i);
  const scene = beatScene(talk, i.beat), root = sceneRoot(scene, i.root), layer = `${root}-x-wires`;
  const here = new Set(sceneElements(scene.text).flatMap((e) => (e.id ? [e.id] : []))), ok = targets(scene, root, layer);
  const missing = [i.from, i.to].find((t) => t !== undefined && !here.has(t));
  if (missing !== undefined) throw new EditError('no-target', `#${missing} is not in ${scene.path}`);
  const wrong = [i.from, i.to].find((t) => t !== undefined && !ok.has(t));
  if (wrong !== undefined) throw new EditError('bad-intent', `#${wrong} is the root, the wire layer or a wire, which a connector cannot attach to`);
  const hasLayer = here.has(layer);
  if (!hasLayer && takenIds(talk).has(layer)) throw new EditError('duplicate-id', `#${layer} already exists in another scene`);
  const id = freshWireId(talk, root, i.heads, rand);
  const anchor = (e: End) => (i[e] === undefined ? undefined : (i.anchors[e] ?? 'auto').replace(/\s+/g, ''));
  const wire: InsertSvgArgs = { parent: layer, tag: 'path', attrs: defined({
    id, d: i.d, fill: 'none', stroke: 'var(--ink)', 'stroke-width': WIRE_STROKE, 'data-from': i.from, 'data-to': i.to,
    'data-from-anchor': anchor('from'), 'data-to-anchor': anchor('to'), 'data-route': i.route ?? 'straight', 'data-made': made,
  }) };
  const base = [...(hasLayer ? [] : [{ parent: root, tag: 'svg', attrs: { id: layer, class: 'x-wires', style: LAYER_STYLE }, index: 0 }]), wire];
  checkSteps(scene, base); // d passes C2.1's path grammar before the heads read it
  const heads = i.heads.map((e): InsertSvgArgs => ({ parent: layer, tag: 'path', attrs: {
    id: headId(id, e), d: headD(i.d, e), fill: 'var(--ink)', 'data-head-of': id, 'data-head': e, 'data-made': made,
  } }));
  const steps = [...base, ...heads];
  checkSteps(scene, steps);
  const svgOps = steps.map((args) => ({ op: 'insertSvgElement' as const, args: args as LeafEditOps['insertSvgElement'] }));
  const ids = [id, ...i.heads.map((e) => headId(id, e))];
  const ops = [...svgOps, ...lifetimeOf(insertLifetimeOps(talk.raw, i.beat, id), ids) as LeafEditParams[]];
  return { op: { op: 'batch', args: { title: 'Insert Connector', ops } }, ids };
}

/** An intent as exact EditParams (insert, connect) or a fresh id (id). Throws EditError for a refused intent. */
export function compose(talk: LoadedTalk, intent: ComposeIntent | ComposeConnectIntent, { made = 'app', rand }: ComposeOptions = {}): ComposeResult {
  if (intent.intent === 'insert') return insert(talk, intent, made, rand);
  if (intent.intent === 'connect') return connect(talk, intent, made, rand);
  return { ids: [freshId(talk, intent.root, intent.kind, rand)] };
}

/** talk.compose over RPC: against the talk on disk, with made 'app'; refusals are EditFailed. */
export function composeAt(root: string, intent: ComposeIntent): ComposeResult {
  const talk = loadTalk(root);
  if (!talk.spine) throw new RpcError(ErrorCode.EditFailed, 'talk.json cannot be loaded', { code: 'invalid-spine' });
  try { return compose(talk, intent); } catch (e) {
    if (e instanceof EditError) throw new RpcError(ErrorCode.EditFailed, e.message, { code: e.code });
    throw e;
  }
}
