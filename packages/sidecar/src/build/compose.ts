// build/compose.ts: talk.compose intents turned into exact EditParams (A7). Pure over a loaded talk,
// so the GUI (over RPC, made 'app') and Claude's tools (in process, made 'claude') emit the same bytes.
// An insert's setBuilds steps carry the beat's builds as composed: apply the op before the next compose.
import {
  EditError, assignId, defaultArrow, defaultBox, deleteElement, fitImage, insertElement, insertLifetimeOps, isAddress, loadTalk, newElementId, parseAddress,
  recordTalk, removeStepsOps, resolveAddress, sceneElements, talkCues, type LoadedTalk, type MadeBy, type PrimitiveBox, type SceneElement, type SourceFile,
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

/** The ids inside el (itself included), which a delete takes with it. */
function subtreeIds(scene: SourceFile, el: SceneElement): string[] {
  const { startOffset: s, endOffset: e } = el.loc;
  return sceneElements(scene.text).flatMap((x) => (x.id && x.loc.startOffset >= s && x.loc.endOffset <= e ? [x.id] : []));
}

/** The JS sites whose recorded calls animate one of the recording keys or an element with one of the ids. */
function jsRefs(talk: LoadedTalk, keys: readonly string[], ids: ReadonlySet<string>): JsRef[] {
  const hit = (k: string) => keys.some((key) => k === key || k.startsWith(`${key}/`)) || ids.has(/^#([^/]+)/.exec(k)?.[1] ?? '');
  return talkCues(talk, recordTalk(talk)).filter((r) => r.origin === 'js' && r.targets.some(hit))
    .map((r) => ({ beat: r.beat, file: r.file!, range: r.range!, method: r.method, sel: r.sel }));
}

/** The build steps whose selector names one of the element's classes. */
function classStepRefs(talk: LoadedTalk, el: SceneElement): StepRef[] {
  const classes = (el.attrs.get('class') ?? '').split(/\s+/).filter((c) => /^[A-Za-z_][\w-]*$/.test(c));
  if (!classes.length || !talk.spine) return [];
  const names = new RegExp(`\\.(?:${classes.join('|')})(?![\\w-])`);
  const { chapters, public: pub } = talk.spine;
  const beats = [...chapters.flatMap((c) => c.beats.map((b) => [`${c.id}.${b.id}`, b] as const)), ...(pub?.beats ?? []).map((b) => [`${pub!.id ?? 'public'}.${b.id}`, b] as const)];
  return beats.flatMap(([beat, b]) => (b.builds ?? []).flatMap((step, index) => (names.test(step.sel) ? [{ beat, index, sel: step.sel }] : [])));
}

/** One id-less element by address: a plain deleteElement (a batch cannot hold an address). */
function deleteAddress(talk: LoadedTalk, address: string): ComposeDeleteResult {
  const scene = sceneFor(talk, parseAddress(address)?.base ?? '');
  const { el, key } = resolveAddress(scene, address);
  const named = assignId(scene, address, takenIds(talk));
  deleteElement(named.scene, named.id); // refuses here what talk.edit would (the scene root)
  const op = { op: 'deleteElement' as const, args: { id: address } };
  return { op, jsRefs: jsRefs(talk, [key], new Set(subtreeIds(scene, el))), stepRefs: classStepRefs(talk, el) };
}

/** Elements by id: one batch deleting each (an id inside another one's subtree goes with it) and removing their steps. */
function deleteIds(talk: LoadedTalk, keys: readonly string[]): ComposeDeleteResult {
  const trees = [...new Set(keys)].map((id) => {
    const scene = sceneFor(talk, id);
    deleteElement(scene, id);
    return { id, inside: subtreeIds(scene, sceneElements(scene.text).find((e) => e.id === id)!) };
  });
  const roots = trees.filter((t) => !trees.some((o) => o !== t && o.inside.includes(t.id)));
  const gone = new Set(roots.flatMap((t) => t.inside));
  const ops = [
    ...roots.map((t) => ({ op: 'deleteElement' as const, args: { id: t.id } })),
    ...removeStepsOps(talk.raw, roots.map((t) => t.id)) as LeafEditParams[],
  ];
  return { op: { op: 'batch', args: { title: 'Delete', ops } }, jsRefs: jsRefs(talk, [], gone) };
}

function remove(talk: LoadedTalk, { ids }: ComposeDeleteIntent): ComposeDeleteResult {
  if (!ids.length) throw new EditError('bad-intent', 'delete needs at least one id');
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
