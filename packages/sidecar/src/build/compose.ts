// build/compose.ts: talk.compose intents turned into exact EditParams (A7). Pure over a loaded talk,
// so the GUI (over RPC, made 'app') and Claude's tools (in process, made 'claude') emit the same bytes.
// An insert's setBuilds steps carry the beat's builds as composed: apply the op before the next compose.
import {
  EditError, PASTE_OFFSET, PRIMITIVE_KINDS, copyStepsOps, defaultArrow, defaultBox, fitImage, insertElement, insertLifetimeOps, loadTalk,
  newElementId, pasteElement, pasteIdMap, sceneElements, type LoadedTalk, type MadeBy, type PrimitiveBox, type SceneElement, type SourceFile,
} from '@sage/core';
import { takenIds } from '../edit.ts';
import {
  ErrorCode, RpcError, elementId, type ArrowPoint, type ComposeDuplicateIntent, type ComposeInsertIntent, type ComposeIdIntent, type ComposeIntent, type ComposeResult, type LeafEditOps, type LeafEditParams,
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

/** scene is the path of the chapter scene holding the source, when it is in one. */
interface Source { html: string; root: string; scene?: string }

/** An element of a chapter scene: its outerHTML, the .scene root holding it and that scene's path. */
function sourceOf(talk: LoadedTalk, id: string): Source {
  for (const scene of chapterScenes(talk)) {
    const els = sceneElements(scene.text);
    const at = els.findIndex((e) => e.id === id);
    if (at < 0) continue;
    let up = els[at]!.parent;
    while (up >= 0 && !classes(els[up]!).includes('scene')) up = els[up]!.parent;
    if (up < 0) throw new EditError('no-root', `#${id} is not inside a .scene root`);
    return { html: scene.text.slice(els[at]!.loc.startOffset, els[at]!.loc.endOffset), root: els[up]!.id!, scene: scene.path };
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

/** The path of the chapter scene holding a fragment's original top element, if one still does. */
function homeOf(talk: LoadedTalk, html: string): string | undefined {
  const top = sceneElements(html.trim())[0]?.id;
  return top === undefined ? undefined : chapterScenes(talk).find((f) => sceneElements(f.text).some((e) => e.id === top))?.path;
}

/** One pasteElement per source, with ids unused across every scene and the batch, then the copied steps
 *  (only for a copy in its source's scene: another chapter's beats could not show it). */
function duplicate(talk: LoadedTalk, i: ComposeDuplicateIntent, made: MadeBy, rand?: () => number): ComposeResult {
  if (i.ids ? i.ids.length === 0 : i.html === undefined || i.root === undefined) throw new EditError('bad-intent', 'a duplicate takes ids or html with a root');
  const sources = i.ids ? i.ids.map((id) => sourceOf(talk, id)) : [{ html: i.html ?? '', root: i.root ?? '', scene: homeOf(talk, i.html ?? '') }];
  const taken = takenIds(talk), seen = new Set<string>(), idMap: Record<string, string> = {};
  const pastes = sources.map((src) => {
    const root = i.root ?? src.root, scene = rootScene(talk, root);
    const id = freshId(talk, root, kindOf(src.html), rand, taken);
    const args = { id, root, html: src.html, dx: i.dx ?? PASTE_OFFSET, dy: i.dy ?? PASTE_OFFSET, made };
    pasteElement(scene, args); // refuses here what talk.edit would (unsafe html, more than one element)
    for (const [old, now] of pasteIdMap(id, src.html)) {
      if (taken.has(now)) throw new EditError('duplicate-id', `#${now} already exists in a scene of this talk`);
      if (old !== null && seen.has(old)) throw new EditError('bad-intent', `#${old} is duplicated twice in one intent`);
      taken.add(now);
      if (old !== null) seen.add(old);
      if (old !== null && src.scene === scene.path) idMap[old] = now;
    }
    return { op: 'pasteElement' as const, args };
  });
  const steps = i.steps === false ? [] : copyStepsOps(talk.raw, idMap) as LeafEditParams[];
  return { op: { op: 'batch', args: { title: i.ids ? 'Duplicate' : 'Paste', ops: [...pastes, ...steps] } }, ids: pastes.map((p) => p.args.id) };
}

/** An intent as exact EditParams (insert, duplicate) or a fresh id (id). Throws EditError for a refused intent. */
export function compose(talk: LoadedTalk, intent: ComposeIntent, { made = 'app', rand }: ComposeOptions = {}): ComposeResult {
  if (intent.intent === 'insert') return insert(talk, intent, made, rand);
  if (intent.intent === 'duplicate') return duplicate(talk, intent, made, rand);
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
