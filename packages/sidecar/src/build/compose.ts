// build/compose.ts: talk.compose intents turned into exact EditParams (A7). Pure over a loaded talk,
// so the GUI (over RPC, made 'app') and Claude's tools (in process, made 'claude') emit the same bytes.
// An insert's setBuilds steps carry the beat's builds as composed: apply the op before the next compose.
import {
  EditError, assignId, defaultArrow, defaultBox, deleteElement, deleteSvgParts, findSteps, fitImage, insertElement, insertLifetimeOps, isAddress, loadTalk, newElementId, parseAddress,
  recordTalk, removeStepsOps, resolveAddress, sceneElements, stepClass, talkCues, type LoadedTalk, type MadeBy, type PrimitiveBox, type SceneElement, type SourceFile,
} from '@sage/core';
import { sceneFor, takenIds } from '../edit.ts';
import {
  ErrorCode, RpcError, elementId, type ArrowPoint, type ComposeDeleteIntent, type ComposeDeleteResult, type ComposeInsertIntent, type ComposeIntent,
  type ComposeResult, type JsRef, type LeafEditOps, type LeafEditParams, type StepRef,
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
function freshId(talk: LoadedTalk, root: string, kind: ComposeInsertIntent['kind'], rand?: () => number): string {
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

/** The scene file that holds a delete key: an id, or the base id of an address. */
function keyScene(talk: LoadedTalk, key: string): SourceFile {
  if (!isAddress(key)) return sceneOf(talk, key);
  const parsed = parseAddress(key);
  if (!parsed) throw new EditError('bad-address', `"${key}" is not an element address`);
  return sceneOf(talk, parsed.base);
}

/** One id-less element by address: a plain deleteElement (a batch cannot hold an address). */
function deleteAddress(talk: LoadedTalk, address: string): ComposeDeleteResult {
  const scene = keyScene(talk, address);
  const { el, key } = resolveAddress(scene, address);
  const named = assignId(scene, address, takenIds(talk));
  deleteElement(named.scene, named.id); // refuses here what talk.edit would (the scene root)
  const els = subtree(scene, el);
  const op = { op: 'deleteElement' as const, args: { id: address } };
  return { op, jsRefs: jsRefs(talk, [key], new Set(idsOf(els))), stepRefs: addressStepRefs(talk, scene, els) };
}

/** deleteElement ops for elements by id (an id inside another one's subtree goes with it), and every id they take. */
function htmlDeletes(talk: LoadedTalk, keys: readonly string[]): { ops: LeafEditParams[]; gone: string[] } {
  const trees = keys.map((id) => {
    const scene = sceneOf(talk, id);
    deleteElement(scene, id);
    return { id, inside: idsOf(subtree(scene, sceneElements(scene.text).find((e) => e.id === id)!)) };
  });
  const roots = trees.filter((t) => !trees.some((o) => o !== t && o.inside.includes(t.id)));
  return { ops: roots.map((t) => ({ op: 'deleteElement' as const, args: { id: t.id } })), gone: roots.flatMap((t) => t.inside) };
}

/** Elements by id: one batch deleting each and removing their steps. */
function deleteIds(talk: LoadedTalk, keys: readonly string[]): ComposeDeleteResult {
  const { ops, gone } = htmlDeletes(talk, keys);
  const steps = removeStepsOps(talk.raw, gone) as LeafEditParams[];
  return { op: { op: 'batch', args: { title: 'Delete', ops: [...ops, ...steps] } }, jsRefs: jsRefs(talk, [], new Set(gone)) };
}

/** True when deleteSvgParts takes the key (an SVG part or an x-wires layer), false for an HTML element. */
function isSvgKey(talk: LoadedTalk, key: string): boolean {
  try { deleteSvgParts(keyScene(talk, key), [key]); return true; } catch (e) {
    if (e instanceof EditError && e.code === 'not-svg') return false;
    throw e;
  }
}

/** The address of element i: steps down from its nearest ancestor with an id (`dfb-x-wires>path:1`). */
function addressOf(els: readonly SceneElement[], i: number): string {
  const el = els[i]!;
  if (el.id || el.parent < 0) return el.id ?? '';
  const tag = el.tag.toLowerCase(), cls = stepClass(el.attrs.get('class'));
  const n = els.filter((x) => x.parent === el.parent && x.tag.toLowerCase() === tag && stepClass(x.attrs.get('class')) === cls).indexOf(el);
  return `${addressOf(els, el.parent)}>${tag}${cls ? `.${cls}` : ''}${n ? `:${n}` : ''}`;
}

/** The key and the head paths that name it (data-head-of, by id or by address), and what they take. */
function svgPart(scene: SourceFile, key: string): { keys: string[]; recKeys: string[]; gone: string[] } {
  const els = sceneElements(scene.text);
  const own = isAddress(key) ? undefined : els.find((e) => e.id === key);
  const { el, key: recKey } = own ? { el: own, key: undefined } : resolveAddress(scene, key);
  const heads = own ? els.flatMap((e, i) => (e.attrs.get('data-head-of') === key ? [{ e, key: e.id || addressOf(els, i) }] : [])) : [];
  const gone = [el, ...heads.map((h) => h.e)].flatMap((x) => idsOf(subtree(scene, x)));
  return { keys: [key, ...heads.map((h) => h.key)], recKeys: recKey ? [recKey] : [], gone };
}

/**
 * SVG parts, connectors (with their heads) and HTML elements by id: one deleteSvgParts per scene,
 * written first so its addresses resolve against the text as loaded, then the deleteElement ops and
 * the steps they leave. Only a single deleteSvgParts with no steps is returned without a batch.
 */
function deleteSvg(talk: LoadedTalk, svg: readonly string[], html: readonly string[]): ComposeDeleteResult {
  const scenes = new Map<string, { scene: SourceFile; keys: string[] }>();
  const recKeys: string[] = [], gone: string[] = [];
  for (const k of svg) {
    const scene = keyScene(talk, k);
    const part = svgPart(scene, k);
    const group = scenes.get(scene.path) ?? { scene, keys: [] };
    scenes.set(scene.path, { scene, keys: [...new Set([...group.keys, ...part.keys])] });
    recKeys.push(...part.recKeys);
    gone.push(...part.gone);
  }
  const svgOps = [...scenes.values()].map(({ scene, keys }) => {
    deleteSvgParts(scene, keys); // refuses here what talk.edit would (too many keys, a scene root)
    return { op: 'deleteSvgParts' as const, args: { keys } };
  });
  const rest = htmlDeletes(talk, html);
  const steps = removeStepsOps(talk.raw, [...gone, ...rest.gone]) as LeafEditParams[];
  const refs = jsRefs(talk, recKeys, new Set([...gone, ...rest.gone]));
  const ops = [...svgOps, ...rest.ops, ...steps];
  return { op: ops.length === 1 ? svgOps[0]! : { op: 'batch', args: { title: 'Delete', ops } }, jsRefs: refs };
}

function remove(talk: LoadedTalk, intent: ComposeDeleteIntent): ComposeDeleteResult {
  const ids = [...new Set(intent.ids)];
  if (!ids.length) throw new EditError('bad-intent', 'delete needs at least one id');
  const svg = ids.filter((k) => isSvgKey(talk, k));
  const html = ids.filter((k) => !svg.includes(k));
  if (svg.length && html.some(isAddress)) throw new EditError('compose-address-multi', 'an element address is deleted alone; give the elements ids to delete them together');
  if (svg.length) return deleteSvg(talk, svg, html);
  if (!ids.some(isAddress)) return deleteIds(talk, ids);
  if (ids.length > 1) throw new EditError('compose-address-multi', 'an element address is deleted alone; give the elements ids to delete them together');
  return deleteAddress(talk, ids[0]!);
}

/** An intent as exact EditParams (insert, delete) or a fresh id (id). Throws EditError for a refused intent. */
export function compose(talk: LoadedTalk, intent: ComposeDeleteIntent, o?: ComposeOptions): ComposeDeleteResult;
export function compose(talk: LoadedTalk, intent: Exclude<ComposeIntent, ComposeDeleteIntent>, o?: ComposeOptions): ComposeResult;
export function compose(talk: LoadedTalk, intent: ComposeIntent, { made = 'app', rand }: ComposeOptions = {}): ComposeResult | ComposeDeleteResult {
  if (intent.intent === 'insert') return insert(talk, intent, made, rand);
  if (intent.intent === 'delete') return remove(talk, intent);
  return { ids: [freshId(talk, intent.root, intent.kind, rand)] };
}

/** talk.compose over RPC: against the talk on disk, with made 'app'; refusals are EditFailed. */
export function composeAt(root: string, intent: ComposeIntent): ComposeResult | ComposeDeleteResult {
  const talk = loadTalk(root);
  if (!talk.spine) throw new RpcError(ErrorCode.EditFailed, 'talk.json cannot be loaded', { code: 'invalid-spine' });
  try { return intent.intent === 'delete' ? compose(talk, intent) : compose(talk, intent); } catch (e) {
    if (e instanceof EditError) throw new RpcError(ErrorCode.EditFailed, e.message, { code: e.code });
    throw e;
  }
}
