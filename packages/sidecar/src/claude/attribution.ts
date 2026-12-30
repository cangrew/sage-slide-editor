// attribution.ts: which scene elements a Claude turn touched (F4.4), pure and inert until F4b.
//
// Each id'd element owns its source slice with its id'd descendants masked out, so elements
// without an id roll up to their nearest id'd ancestor and a change inside #child never
// reports #parent. Content outside every id'd element is owned by the scene itself (id null).
// Whitespace touching a masked id'd element, or at either end of the scene, sits between
// elements and is ignored; all other whitespace is content (code blocks indent with it). An id'd descendant present on both sides leaves a marker in its owner's slice
// (reordering it changes the owner); one added or removed leaves nothing, as it is reported
// on its own. A duplicated id compares all its occurrences together, and only its first
// occurrence leaves a marker, so adding or removing a copy reports the id alone.
import { sceneElements, type SceneElement } from '@sage/core';

export type SceneChangeKind = 'added' | 'removed' | 'changed';

export interface SceneChange {
  /** The element's id, or null for content outside every id'd element. */
  id: string | null;
  change: SceneChangeKind;
  /** The element's data-made value (after the turn, or before it for a removal). */
  made: string | null;
}

interface Owned {
  slice: string;
  made: string | null;
}

const ROOT = -1;
const DUPLICATE_SEPARATOR = '\u0000';

/** Index of each element's nearest id'd ancestor (ROOT when there is none). */
function ownerOf(els: readonly SceneElement[]): number[] {
  return els.map((e) => {
    let p = e.parent;
    while (p !== ROOT && !els[p]!.id) p = els[p]!.parent;
    return p;
  });
}

/** Indexes of the first element carrying each id in `keep`. */
function firstOfKept(els: readonly SceneElement[], keep: ReadonlySet<string>): Set<number> {
  const firsts = new Map<string, number>();
  els.forEach((e, i) => {
    if (e.id && keep.has(e.id) && !firsts.has(e.id)) firsts.set(e.id, i);
  });
  return new Set(firsts.values());
}

/** The source of one owner with its directly owned id'd elements masked. */
function maskedSlice(text: string, els: readonly SceneElement[], owners: readonly number[], owner: number, marked: ReadonlySet<number>): string {
  const start = owner === ROOT ? 0 : els[owner]!.loc.startOffset;
  const end = owner === ROOT ? text.length : els[owner]!.loc.endOffset;
  const owned = els.flatMap((e, i) => (owners[i] === owner && e.id ? [i] : []));
  const gaps = [start, ...owned.map((i) => els[i]!.loc.endOffset)].map((from, k) => {
    const gap = text.slice(from, k < owned.length ? els[owned[k]!]!.loc.startOffset : end);
    const head = k > 0 ? gap.trimStart() : gap;
    return k < owned.length ? head.trimEnd() : head;
  });
  const masks = owned.map((i) => (marked.has(i) ? `<#${els[i]!.id}>` : ''));
  const out = gaps.map((gap, k) => gap + (masks[k] ?? '')).join('');
  return owner === ROOT ? out.trim() : out;
}

/** Owned slices keyed by id (null for the scene itself), in document order. */
function ownedSlices(text: string, els: readonly SceneElement[], keep: ReadonlySet<string>): Map<string | null, Owned> {
  const owners = ownerOf(els);
  const marked = firstOfKept(els, keep);
  const out = new Map<string | null, Owned>([[null, { slice: maskedSlice(text, els, owners, ROOT, marked), made: null }]]);
  els.forEach((e, i) => {
    if (!e.id) return;
    const slice = maskedSlice(text, els, owners, i, marked);
    const prev = out.get(e.id);
    out.set(e.id, prev
      ? { ...prev, slice: prev.slice + DUPLICATE_SEPARATOR + slice }
      : { slice, made: e.attrs.get('data-made') ?? null });
  });
  return out;
}

const idsOf = (els: readonly SceneElement[]): Set<string> => new Set(els.flatMap((e) => (e.id ? [e.id] : [])));

/**
 * The id'd elements of a scene fragment that differ between `before` and `after`: added and
 * changed ones in the order of `after`, then removed ones in the order of `before`.
 */
export function sceneChanges(before: string, after: string): SceneChange[] {
  const beforeEls = sceneElements(before);
  const afterEls = sceneElements(after);
  const afterIds = idsOf(afterEls);
  const common = new Set([...idsOf(beforeEls)].filter((id) => afterIds.has(id)));
  const was = ownedSlices(before, beforeEls, common);
  const now = ownedSlices(after, afterEls, common);
  const touched: SceneChange[] = [...now].flatMap(([id, o]): SceneChange[] => {
    const old = was.get(id);
    if (!old) return [{ id, change: 'added', made: o.made }];
    return old.slice === o.slice ? [] : [{ id, change: 'changed', made: o.made }];
  });
  const removed: SceneChange[] = [...was]
    .filter(([id]) => !now.has(id))
    .map(([id, o]) => ({ id, change: 'removed' as const, made: o.made }));
  return [...touched, ...removed];
}
