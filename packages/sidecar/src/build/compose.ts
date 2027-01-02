// build/compose.ts: talk.compose intents turned into exact EditParams (A7). Pure over a loaded talk,
// so the GUI (over RPC, made 'app') and Claude's tools (in process, made 'claude') emit the same bytes.
// An insert's setBuilds steps carry the beat's builds as composed: apply the op before the next compose.
import {
  EditError, PASTE_OFFSET, PRIMITIVE_KINDS, applyPatches, assignId, copyStepsOps, defaultArrow, defaultBox, deleteElement, findSteps, fitImage, insertElement, insertLifetimeOps,
  insertSvgElement, isAddress, isPaint, parseDecls, loadTalk, readArrow, newElementId, parseAddress, pasteElement, pasteIdMap, recordTalk, removeStepsOps, resolveAddress, retargetStepsOps, sceneElements, talkCues,
  type ArrowSpec, type InsertSvgArgs, type LoadedTalk, type MadeBy, type PrimitiveBox, type SceneElement, type SourceFile,
} from '@sage/core';
import { sceneFor, takenIds } from '../edit.ts';
import {
  ErrorCode, RpcError, elementId, type ArrowPoint, type ComposeConnectIntent, type ComposeDeleteIntent, type ComposeDeleteResult, type ComposeDuplicateIntent, type ComposeIdIntent,
  type ComposeArrowToConnectorIntent, type ComposeInsertIntent, type ComposeIntent, type ComposeResult, type ConnectEnd, type JsRef, type LeafEditOps, type LeafEditParams, type StepRef,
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

const chapterScenes = (talk: LoadedTalk): SourceFile[] =>
  [...talk.chapters, ...(talk.publicChapter ? [talk.publicChapter] : [])].flatMap((c) => (c.scene ? [c.scene] : []));
const classes = (e: SceneElement) => (e.attrs.get('class') ?? '').split(/\s+/);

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
function freshId(talk: LoadedTalk, root: string, kind: ComposeIdIntent['kind'], rand?: () => number, taken = takenIds(talk)): string {
  const id = placed(() => newElementId(root, kind, taken, rand));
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

type End = ConnectEnd;

const LAYER_STYLE = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:5';
const WIRE_STROKE = 2, HEAD_LEN = 12, WIRE_IDS = 0x10000;
const ABSOLUTE_ROUTE = /^\s*M[\d\s.,eE+-]*(?:[LC][\d\s.,eE+-]*)*$/;
const headId = (wire: string, end: End) => `${wire}-head-${end}`;
// The wire anchor grammar (engine wires.parseAnchor, the canvas connect message): a name or an x,y fraction pair.
const FRACTION = String.raw`(?:0(?:\.\d+)?|1(?:\.0+)?|\.\d+)`;
const ANCHOR = new RegExp(`^(?:auto|center|top|right|bottom|left|(?:top|bottom)-(?:left|right)|${FRACTION}\\s*,\\s*${FRACTION})$`);

/** The routes canvas.js redraws a connector along. */
export const CONNECT_ROUTES: readonly unknown[] = ['straight', 'elbow', 'curve'];

/** What connect and arrowToConnector share: the ends, anchors, heads and route of the wire. */
type WireSpec = Omit<ComposeConnectIntent, 'intent' | 'beat' | 'root'>;
/** Refuses as bad-intent what Claude's in-process path could pass: bad heads or anchors, no attached end, a self loop. */
function checkConnect(i: WireSpec): void {
  const bad = (m: string): never => { throw new EditError('bad-intent', m); };
  const { heads, anchors } = i;
  if (!Array.isArray(heads) || heads.some((e) => e !== 'from' && e !== 'to') || new Set(heads).size !== heads.length) bad('heads must be distinct ends, from or to');
  if (typeof anchors !== 'object' || anchors === null) bad('anchors must be an object');
  const badAnchor = (['from', 'to'] as const).find((e) => anchors[e] !== undefined && (typeof anchors[e] !== 'string' || !ANCHOR.test(anchors[e])));
  if (badAnchor) bad(`the ${badAnchor} anchor must be auto, a named anchor or an x,y fraction pair`);
  if (i.route !== undefined && !CONNECT_ROUTES.includes(i.route)) bad('route must be straight, elbow or curve');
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

interface Look { stroke: string; width: number }

/** The wire-layer steps for one connector in scene: the layer if absent, the path #id, its heads. */
function wireSteps(talk: LoadedTalk, scene: SourceFile, root: string, i: WireSpec, id: string, made: MadeBy, look: Look): InsertSvgArgs[] {
  const layer = `${root}-x-wires`;
  const here = new Set(sceneElements(scene.text).flatMap((e) => (e.id ? [e.id] : []))), ok = targets(scene, root, layer);
  const missing = [i.from, i.to].find((t) => t !== undefined && !here.has(t));
  if (missing !== undefined) throw new EditError('no-target', `#${missing} is not in ${scene.path}`);
  const wrong = [i.from, i.to].find((t) => t !== undefined && !ok.has(t));
  if (wrong !== undefined) throw new EditError('bad-intent', `#${wrong} is the root, the wire layer or a wire, which a connector cannot attach to`);
  const hasLayer = here.has(layer);
  if (!hasLayer && takenIds(talk).has(layer)) throw new EditError('duplicate-id', `#${layer} already exists in another scene`);
  const anchor = (e: End) => (i[e] === undefined ? undefined : (i.anchors[e] ?? 'auto').replace(/\s+/g, ''));
  const wire: InsertSvgArgs = { parent: layer, tag: 'path', attrs: defined({
    id, d: i.d, fill: 'none', stroke: look.stroke, 'stroke-width': look.width, 'data-from': i.from, 'data-to': i.to,
    'data-from-anchor': anchor('from'), 'data-to-anchor': anchor('to'), 'data-route': i.route ?? 'straight', 'data-made': made,
  }) };
  const base = [...(hasLayer ? [] : [{ parent: root, tag: 'svg', attrs: { id: layer, class: 'x-wires', style: LAYER_STYLE }, index: 0 }]), wire];
  checkSteps(scene, base); // d passes C2.1's path grammar before the heads read it
  const heads = i.heads.map((e): InsertSvgArgs => ({ parent: layer, tag: 'path', attrs: {
    id: headId(id, e), d: headD(i.d, e), fill: look.stroke, 'data-head-of': id, 'data-head': e, 'data-made': made,
  } }));
  const steps = [...base, ...heads];
  checkSteps(scene, steps);
  return steps;
}
const svgOps = (steps: readonly InsertSvgArgs[]) => steps.map((args) => ({ op: 'insertSvgElement' as const, args: args as LeafEditOps['insertSvgElement'] }));
const INK: Look = { stroke: 'var(--ink)', width: WIRE_STROKE };

/** One connector: its wire-layer steps, then the path's lifetime. */
function connect(talk: LoadedTalk, i: ComposeConnectIntent, made: MadeBy, rand?: () => number): ComposeResult {
  checkConnect(i);
  const scene = beatScene(talk, i.beat), root = sceneRoot(scene, i.root);
  const id = freshWireId(talk, root, i.heads, rand), ids = [id, ...i.heads.map((e) => headId(id, e))];
  const ops = [...svgOps(wireSteps(talk, scene, root, i, id, made, INK)), ...lifetimeOf(insertLifetimeOps(talk.raw, i.beat, id), ids) as LeafEditParams[]];
  return { op: { op: 'batch', args: { title: 'Insert Connector', ops } }, ids };
}

/** The arrow's stroke: its last color declaration (as CSS applies it) or var(--ink); one a stroke cannot hold is refused. */
function arrowStroke(id: string, style: string): string {
  const decl = parseDecls(style).filter((d) => d.name === 'color').at(-1);
  const color = decl ? style.slice(decl.valueStart, decl.valueEnd) : INK.stroke;
  if (!isPaint(color)) throw new EditError('bad-intent', `#${id}'s color ${JSON.stringify(color)} is not a hex colour or var() token a connector can carry`);
  return color;
}

/** #id's source and its arrow, refused unless it is a free arrow as insert placed it. */
function freeArrow(talk: LoadedTalk, id: string): Source & { arrow: ArrowSpec } {
  const src = sourceOf(talk, id), arrow = readArrow(src.html);
  if (!arrow) throw new EditError('bad-intent', `#${id} is not a free arrow as the app places it (an x-arrow not edited by hand)`);
  return { ...src, arrow };
}

/** A free arrow as a connector: delete it, then its wire-layer steps with the path under its id; its steps then take the heads too. */
function arrowToConnector(talk: LoadedTalk, i: ComposeArrowToConnectorIntent, made: MadeBy): ComposeResult {
  checkConnect(i);
  const scene = sceneOf(talk, i.id), { html, root, arrow } = freeArrow(talk, i.id);
  const ids = [i.id, ...i.heads.map((e) => headId(i.id, e))], taken = takenIds(talk);
  const clash = ids.slice(1).find((h) => taken.has(h) || !elementId(h));
  if (clash !== undefined) throw new EditError('bad-id', `#${clash} is taken or longer than an element id may be`);
  const stroke = arrowStroke(i.id, sceneElements(html)[0]!.attrs.get('style') ?? '');
  const gone = { ...scene, text: applyPatches(scene.text, deleteElement(scene, i.id).patches, scene.path) };
  const steps = wireSteps(talk, gone, root, i, i.id, made, { stroke, width: arrow.width });
  const lifetime = ids.length > 1 ? retargetStepsOps(talk.raw, i.id, ids.map((x) => `#${x}`).join(', ')) as LeafEditParams[] : [];
  const ops = [{ op: 'deleteElement' as const, args: { id: i.id } }, ...svgOps(steps), ...lifetime];
  return { op: { op: 'batch', args: { title: 'Convert to Connector', ops } }, ids };
}

/** The elements inside el (itself included), which a delete takes with it. */
function subtree(scene: SourceFile, el: SceneElement): SceneElement[] {
  const { startOffset: s, endOffset: e } = el.loc;
  return sceneElements(scene.text).filter((x) => x.loc.startOffset >= s && x.loc.endOffset <= e);
}
const idsOf = (els: readonly SceneElement[]) => els.flatMap((x) => (x.id ? [x.id] : []));

/** The scene file that holds #id, refused as EditError like every other compose refusal. */
function sceneOf(talk: LoadedTalk, id: string): SourceFile {
  try { return sceneFor(talk, id); } catch (e) {
    const code = e instanceof RpcError ? (e.data as { code?: unknown } | undefined)?.code : undefined;
    throw typeof code === 'string' ? new EditError(code, (e as Error).message) : e;
  }
}

/** The JS sites whose recorded calls animate one of the recording keys or an element with one of the ids. */
function jsRefs(talk: LoadedTalk, keys: readonly string[], ids: ReadonlySet<string>): JsRef[] {
  const hit = (k: string) => keys.some((key) => k === key || k.startsWith(`${key}/`)) || ids.has(/^#([^/]+)/.exec(k)?.[1] ?? '');
  return talkCues(talk, recordTalk(talk)).filter((r) => r.origin === 'js' && r.targets.some(hit))
    .map((r) => ({ beat: r.beat, file: r.file!, range: r.range!, method: r.method, sel: r.sel }));
}

/** The beats setBuilds can reach (the first of a repeated chapter or beat id), with their chapter. */
function spineBeats(talk: LoadedTalk): { chapter: string; ref: string; builds: readonly { sel: string }[] }[] {
  const { chapters, public: pub } = talk.spine!;
  const all = [...chapters, ...(pub ? [{ ...pub, id: pub.id ?? 'public' }] : [])];
  const first = <T>(xs: T[], id: (x: T) => string) => xs.filter((x, i) => xs.findIndex((y) => id(y) === id(x)) === i);
  return first(all, (c) => c.id).flatMap((c) => first(c.beats, (b) => b.id).map((b) => ({ chapter: c.id, ref: `${c.id}.${b.id}`, builds: b.builds ?? [] })));
}

/**
 * The build steps a plain address delete leaves behind: those targeting an id inside the subtree
 * (in any beat), and those in the scene's own beats whose selector names a class in the subtree.
 */
function addressStepRefs(talk: LoadedTalk, scene: SourceFile, els: readonly SceneElement[]): StepRef[] {
  const byId = new Set(findSteps(talk.raw, idsOf(els)).map((f) => `${f.ref}:${f.index}`));
  const classes = [...new Set(els.flatMap((e) => (e.attrs.get('class') ?? '').split(/\s+/)).filter((c) => /^[A-Za-z_][\w-]*$/.test(c)))];
  const names = classes.length ? new RegExp(`\\.(?:${classes.join('|')})(?![\\w-])`) : null;
  const inScene = new Set([...talk.chapters, ...(talk.publicChapter ? [talk.publicChapter] : [])].filter((c) => c.scene?.path === scene.path).map((c) => c.id));
  return spineBeats(talk).flatMap(({ chapter, ref, builds }) => builds.flatMap((step, index) => (
    byId.has(`${ref}:${index}`) || (inScene.has(chapter) && names?.test(step.sel)) ? [{ beat: ref, index, sel: step.sel }] : [])));
}

/** One id-less element by address: a plain deleteElement (a batch cannot hold an address). */
function deleteAddress(talk: LoadedTalk, address: string): ComposeDeleteResult {
  const parsed = parseAddress(address);
  if (!parsed) throw new EditError('bad-address', `"${address}" is not an element address`);
  const scene = sceneOf(talk, parsed.base);
  const { el, key } = resolveAddress(scene, address);
  const named = assignId(scene, address, takenIds(talk));
  deleteElement(named.scene, named.id); // refuses here what talk.edit would (the scene root)
  const els = subtree(scene, el);
  const op = { op: 'deleteElement' as const, args: { id: address } };
  return { op, jsRefs: jsRefs(talk, [key], new Set(idsOf(els))), stepRefs: addressStepRefs(talk, scene, els) };
}

/** Elements by id: one batch deleting each (an id inside another one's subtree goes with it) and removing their steps. */
function deleteIds(talk: LoadedTalk, keys: readonly string[]): ComposeDeleteResult {
  const trees = keys.map((id) => {
    const scene = sceneOf(talk, id);
    deleteElement(scene, id);
    return { id, inside: idsOf(subtree(scene, sceneElements(scene.text).find((e) => e.id === id)!)) };
  });
  const roots = trees.filter((t) => !trees.some((o) => o !== t && o.inside.includes(t.id)));
  const gone = new Set(roots.flatMap((t) => t.inside));
  const ops = [
    ...roots.map((t) => ({ op: 'deleteElement' as const, args: { id: t.id } })),
    ...removeStepsOps(talk.raw, [...gone]) as LeafEditParams[],
  ];
  return { op: { op: 'batch', args: { title: 'Delete', ops } }, jsRefs: jsRefs(talk, [], gone) };
}

function remove(talk: LoadedTalk, intent: ComposeDeleteIntent): ComposeDeleteResult {
  const ids = [...new Set(intent.ids)];
  if (!ids.length) throw new EditError('bad-intent', 'delete needs at least one id');
  if (!ids.some(isAddress)) return deleteIds(talk, ids);
  if (ids.length > 1) throw new EditError('compose-address-multi', 'an element address is deleted alone; give the elements ids to delete them together');
  return deleteAddress(talk, ids[0]!);
}

interface Source { html: string; root: string }

/** An element of a chapter scene: its outerHTML and the .scene root holding it. */
function sourceOf(talk: LoadedTalk, id: string): Source {
  for (const scene of chapterScenes(talk)) {
    const els = sceneElements(scene.text);
    const at = els.findIndex((e) => e.id === id);
    if (at < 0) continue;
    let up = els[at]!.parent;
    while (up >= 0 && !classes(els[up]!).includes('scene')) up = els[up]!.parent;
    if (up < 0) throw new EditError('no-root', `#${id} is not inside a .scene root`);
    return { html: scene.text.slice(els[at]!.loc.startOffset, els[at]!.loc.endOffset), root: els[up]!.id! };
  }
  throw new EditError('no-element', `no element #${id} in a chapter scene`);
}

/** The x-<kind> of a fragment's top element, so a copy is named like its source (box for plain markup). */
function kindOf(html: string): ComposeIdIntent['kind'] {
  const top = sceneElements(html.trim())[0];
  const own = top ? classes(top) : [];
  return (['arrow', ...PRIMITIVE_KINDS] as const).find((k) => own.includes(`x-${k}`)) ?? 'box';
}

/** The chapter scene holding the .scene element #root. */
function rootScene(talk: LoadedTalk, root: string): SourceFile {
  const scene = chapterScenes(talk).find((f) => sceneElements(f.text).some((e) => e.id === root && classes(e).includes('scene')));
  if (!scene) throw new EditError('no-root', `no chapter scene has a .scene element #${root}`);
  return scene;
}

/** One pasteElement per source, with ids unused across every scene and the batch, then the copied steps
 *  (only of an old id in the copy's scene: another chapter's beats could not show the copy). */
function duplicate(talk: LoadedTalk, i: ComposeDuplicateIntent, made: MadeBy, rand?: () => number): ComposeResult {
  if (i.ids ? i.ids.length === 0 || i.html !== undefined : i.html === undefined || i.root === undefined) throw new EditError('bad-intent', 'a duplicate takes ids or html with a root');
  const sources = i.ids ? i.ids.map((id) => sourceOf(talk, id)) : [{ html: i.html ?? '', root: i.root ?? '' }];
  const taken = takenIds(talk), seen = new Set<string>(), pairs: [string, string][] = [];
  const pastes = sources.map((src) => {
    const root = i.root ?? src.root, scene = rootScene(talk, root);
    const here = new Set(sceneElements(scene.text).map((e) => e.id));
    const id = freshId(talk, root, kindOf(src.html), rand, taken);
    const args = { id, root, html: src.html, dx: i.dx ?? PASTE_OFFSET, dy: i.dy ?? PASTE_OFFSET, made };
    pasteElement(scene, args); // refuses here what talk.edit would (unsafe html, more than one element)
    for (const [old, now] of pasteIdMap(id, src.html)) {
      if (!elementId(now)) throw new EditError('bad-id', `"${now}" is not an id the wire can address; rename #${old} in the html`);
      if (taken.has(now)) throw new EditError('duplicate-id', `#${now} already exists in a scene of this talk`);
      if (old !== null && seen.has(old)) throw new EditError('bad-intent', `#${old} is duplicated twice in one intent`);
      taken.add(now);
      if (old !== null) seen.add(old);
      if (old !== null && here.has(old)) pairs.push([old, now]);
    }
    return { op: 'pasteElement' as const, args };
  });
  const steps = i.steps === false ? [] : copyStepsOps(talk.raw, Object.fromEntries(pairs)) as LeafEditParams[];
  return { op: { op: 'batch', args: { title: i.ids ? 'Duplicate' : 'Paste', ops: [...pastes, ...steps] } }, ids: pastes.map((p) => p.args.id) };
}

/** An intent as exact EditParams (insert, connect, arrowToConnector, delete, duplicate) or a fresh id (id). Throws EditError for a refused intent. */
export function compose(talk: LoadedTalk, intent: ComposeDeleteIntent, o?: ComposeOptions): ComposeDeleteResult;
export function compose(talk: LoadedTalk, intent: Exclude<ComposeIntent, ComposeDeleteIntent>, o?: ComposeOptions): ComposeResult;
export function compose(talk: LoadedTalk, intent: ComposeIntent, { made = 'app', rand }: ComposeOptions = {}): ComposeResult | ComposeDeleteResult {
  if (intent.intent === 'insert') return insert(talk, intent, made, rand);
  if (intent.intent === 'connect') return connect(talk, intent, made, rand);
  if (intent.intent === 'arrowToConnector') return arrowToConnector(talk, intent, made);
  if (intent.intent === 'delete') return remove(talk, intent);
  if (intent.intent === 'duplicate') return duplicate(talk, intent, made, rand);
  return { ids: [freshId(talk, intent.root, intent.kind, rand)] };
}

/** talk.compose against the talk on disk, with made 'app' over RPC ('claude' from Claude's tools); refusals are EditFailed. */
export function composeAt(root: string, intent: ComposeIntent, o: ComposeOptions = {}): ComposeResult | ComposeDeleteResult {
  const talk = loadTalk(root);
  if (!talk.spine) throw new RpcError(ErrorCode.EditFailed, 'talk.json cannot be loaded', { code: 'invalid-spine' });
  return asRpc(() => (intent.intent === 'delete' ? compose(talk, intent, o) : compose(talk, intent, o)));
}

/** #id's free arrow in the talk at `root` (for Claude's convert, which gives only the ends), refused as compose refuses. */
export function freeArrowAt(root: string, id: string): ArrowSpec {
  return asRpc(() => freeArrow(loadTalk(root), id).arrow);
}

function asRpc<T>(run: () => T): T {
  try { return run(); } catch (e) {
    if (e instanceof EditError) throw new RpcError(ErrorCode.EditFailed, e.message, { code: e.code });
    throw e;
  }
}
