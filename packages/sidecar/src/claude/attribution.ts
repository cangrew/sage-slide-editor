// attribution.ts: which scene elements a Claude turn touched (F4.4), pure and inert until F4b.
//
// Each id'd element owns its source slice with its id'd descendants masked out, so elements
// without an id roll up to their nearest id'd ancestor and a change inside #child never
// reports #parent. Content outside every id'd element is owned by the scene itself (id null).
// Whitespace at either end of the scene is ignored. A whitespace run touching a masked id'd
// element is ignored when it holds a newline (indentation between lines) and otherwise counts
// as one space, since inline spacing renders. All other whitespace is content (code blocks
// indent with it). An id'd descendant present on both sides leaves a marker in its owner's
// slice (reordering it changes the owner); one added or removed leaves nothing, as it is
// reported on its own. A duplicated id compares all its occurrences together, and only its
// first occurrence leaves a marker, so adding or removing a copy reports the id alone.
// Slices are compared as structured values, so no source text can forge a marker.
//
// Beats (F4.5): a motion file's beat owns the trimmed source from its Talk.beat registration
// to the next one (text before the first registration belongs to no beat), and a talk.json
// beat is its whole JSON value, builds and presets included. A repeated beat compares all its
// occurrences together. attribute() names the beat each changed element belongs to.
import { sceneElements, type SceneElement } from '@sage/core';
import { beatRegistrations } from './beat-locator.ts';

export type SceneChangeKind = 'added' | 'removed' | 'changed';

export interface SceneChange {
  /** The element's id, or null for content outside every id'd element. */
  id: string | null;
  change: SceneChangeKind;
  /** The element's data-made value (after the turn, or before it for a removal). */
  made: string | null;
}

/** One occurrence of an owner: its source gaps, and the id marked after each gap but the last. */
interface Slice {
  gaps: string[];
  marks: string[];
}

interface Owned {
  slices: Slice[];
  made: string | null;
}

const ROOT = -1;

/** Index of each element's nearest id'd ancestor (ROOT when there is none). */
function ownerOf(els: readonly SceneElement[]): number[] {
  return els.map((e) => {
    let p = e.parent;
    while (p !== ROOT && !els[p]!.id) p = els[p]!.parent;
    return p;
  });
}

/**
 * The directly owned id'd elements of every owner (ROOT included), in source order. An
 * element that starts inside the previous one's range (parse5 foster parenting moves
 * elements out of source order) is dropped, so the gaps between them never overlap.
 */
function ownedByOwner(els: readonly SceneElement[], owners: readonly number[]): Map<number, number[]> {
  const grouped = new Map<number, number[]>();
  els.forEach((e, i) => {
    if (!e.id) return;
    const list = grouped.get(owners[i]!);
    if (list) list.push(i);
    else grouped.set(owners[i]!, [i]);
  });
  const ordered = [...grouped].map(([owner, idxs]): [number, number[]] => {
    const sorted = [...idxs].sort((a, b) => els[a]!.loc.startOffset - els[b]!.loc.startOffset);
    const kept = sorted.filter((i, k) => k === 0 || els[i]!.loc.startOffset >= els[sorted[k - 1]!]!.loc.endOffset);
    return [owner, kept];
  });
  return new Map(ordered);
}

/** Indexes of the first element carrying each id in `keep`. */
function firstOfKept(els: readonly SceneElement[], keep: ReadonlySet<string>): Set<number> {
  const firsts = new Map<string, number>();
  els.forEach((e, i) => {
    if (e.id && keep.has(e.id) && !firsts.has(e.id)) firsts.set(e.id, i);
  });
  return new Set(firsts.values());
}

/** A whitespace run beside a mask: dropped when it holds a newline, else one space. */
const maskSpace = (run: string): string => (run === '' || run.includes('\n') ? '' : ' ');

/** A gap with the whitespace on its masked sides normalised. */
function trimGap(gap: string, afterMask: boolean, beforeMask: boolean): string {
  const lead = afterMask ? /^\s*/.exec(gap)![0] : '';
  const rest = gap.slice(lead.length);
  const trail = beforeMask ? /\s*$/.exec(rest)![0] : '';
  const body = rest.slice(0, rest.length - trail.length);
  if (body === '' && afterMask && beforeMask) return maskSpace(lead + trail);
  return (afterMask ? maskSpace(lead) : '') + body + (beforeMask ? maskSpace(trail) : '');
}

/** The source of one owner with its directly owned id'd elements masked. */
function maskedSlice(text: string, els: readonly SceneElement[], owned: readonly number[], owner: number, marked: ReadonlySet<number>): Slice {
  const start = owner === ROOT ? 0 : els[owner]!.loc.startOffset;
  const end = owner === ROOT ? text.length : els[owner]!.loc.endOffset;
  const gaps = [start, ...owned.map((i) => els[i]!.loc.endOffset)].map((from, k) => {
    const to = k < owned.length ? els[owned[k]!]!.loc.startOffset : end;
    return trimGap(text.slice(from, to), k > 0, k < owned.length);
  });
  const ends = owner === ROOT ? [gaps[0]!.trimStart(), ...gaps.slice(1)] : gaps;
  const trimmed = owner === ROOT ? [...ends.slice(0, -1), ends[ends.length - 1]!.trimEnd()] : ends;
  return joinUnmarked(trimmed, owned.map((i) => (marked.has(i) ? els[i]!.id! : null)));
}

/** Gaps and marks with each unmarked mask removed and the gaps beside it joined. */
function joinUnmarked(gaps: readonly string[], marks: readonly (string | null)[]): Slice {
  const runs: string[][] = [[gaps[0]!]];
  const kept: string[] = [];
  marks.forEach((mark, k) => {
    if (mark === null) runs[runs.length - 1]!.push(gaps[k + 1]!);
    else {
      kept.push(mark);
      runs.push([gaps[k + 1]!]);
    }
  });
  return { gaps: runs.map((run) => run.join('')), marks: kept };
}

/** Owned slices keyed by id (null for the scene itself), in document order. */
function ownedSlices(text: string, els: readonly SceneElement[], keep: ReadonlySet<string>): Map<string | null, Owned> {
  const owners = ownerOf(els);
  const owned = ownedByOwner(els, owners);
  const marked = firstOfKept(els, keep);
  const sliceOf = (owner: number) => maskedSlice(text, els, owned.get(owner) ?? [], owner, marked);
  const out = new Map<string | null, Owned>([[null, { slices: [sliceOf(ROOT)], made: null }]]);
  els.forEach((e, i) => {
    if (!e.id) return;
    const prev = out.get(e.id);
    const made = prev?.made ?? e.attrs.get('data-made') ?? null;
    out.set(e.id, { slices: [...(prev?.slices ?? []), sliceOf(i)], made });
  });
  return out;
}

const idsOf = (els: readonly SceneElement[]): Set<string> => new Set(els.flatMap((e) => (e.id ? [e.id] : [])));

const sameSlices = (a: Owned, b: Owned): boolean => JSON.stringify(a.slices) === JSON.stringify(b.slices);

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
    return sameSlices(old, o) ? [] : [{ id, change: 'changed', made: o.made }];
  });
  const removed: SceneChange[] = [...was]
    .filter(([id]) => !now.has(id))
    .map(([id, o]) => ({ id, change: 'removed' as const, made: o.made }));
  return [...touched, ...removed];
}

export interface BeatChange {
  /** The beat's `chapter.beat` id. */
  beat: string;
  change: SceneChangeKind;
}

/** Every occurrence of a beat, keyed internally so distinct beats never collide. */
type Keyed = Map<string, { beat: string; bodies: string[] }>;

/** Groups [key, beat, body] entries, so a repeated key compares all its occurrences together. */
const grouped = (entries: readonly (readonly [string, string, string])[]): Keyed =>
  entries.reduce((out, [key, beat, body]) => out.set(key, { beat, bodies: [...(out.get(key)?.bodies ?? []), body] }), new Map() as Keyed);

/** Added and changed keys in the order of `after`, then removed keys in the order of `before`. */
function diffKeyed(before: Keyed, after: Keyed): BeatChange[] {
  const touched = [...after].flatMap(([key, { beat, bodies }]): BeatChange[] => {
    const old = before.get(key);
    if (old === undefined) return [{ beat, change: 'added' }];
    return JSON.stringify(old.bodies) === JSON.stringify(bodies) ? [] : [{ beat, change: 'changed' }];
  });
  const removed = [...before].filter(([key]) => !after.has(key)).map(([, { beat }]) => ({ beat, change: 'removed' as const }));
  return [...touched, ...removed];
}

/** Each registration's trimmed body [at, nextAt), every registration of a repeated id included. */
function motionBodies(src: string): Keyed {
  const regs = beatRegistrations(src);
  return grouped(regs.map((r, k) => [r.id, r.id, src.slice(r.at, regs[k + 1]?.at ?? src.length).trim()] as const));
}

/** The beats of a motion file whose registration was added, removed or edited. */
export function motionChanges(before: string, after: string): BeatChange[] {
  return diffKeyed(motionBodies(before), motionBodies(after));
}

interface BeatLike {
  id: string;
  builds?: readonly { sel?: unknown }[];
}

interface ChapterLike {
  id: string;
  beats?: readonly BeatLike[];
}

interface SpineJson {
  chapters?: readonly ChapterLike[];
  public?: { id?: string; beats?: readonly BeatLike[] };
}

function parseSpineJson(text: string, side: string): SpineJson {
  let spine: unknown;
  try {
    spine = JSON.parse(text);
  } catch (e) {
    throw new Error(`talk.json ${side} the turn is not valid JSON: ${(e as Error).message}`);
  }
  if (typeof spine !== 'object' || spine === null || Array.isArray(spine)) throw new Error(`talk.json ${side} the turn is not a JSON object`);
  return spine as SpineJson;
}

/** The entries of `v` that are objects with a string id; anything else (a half-edited spine) is skipped. */
const withIds = <T extends { id: string }>(v: unknown): T[] =>
  (Array.isArray(v) ? v : []).filter((e): e is T => typeof e === 'object' && e !== null && typeof (e as { id?: unknown }).id === 'string');

/** Every beat's JSON keyed by its (chapter, beat) pair, the public cut included when it has an id. */
function spineBeats(spine: SpineJson): Keyed {
  const pub = withIds<ChapterLike>([spine.public]);
  const chapters = [...withIds<ChapterLike>(spine.chapters), ...pub];
  return grouped(chapters.flatMap((c) => withIds<BeatLike>(c.beats).map((b) => [JSON.stringify([c.id, b.id]), `${c.id}.${b.id}`, JSON.stringify(b)] as const)));
}

/** The beats of talk.json whose JSON (notes, builds, presets and all) differs. */
export function spineChanges(before: string, after: string): BeatChange[] {
  return diffKeyed(spineBeats(parseSpineJson(before, 'before')), spineBeats(parseSpineJson(after, 'after')));
}

export interface AttributedChange extends SceneChange {
  /** The `chapter.beat` the element belongs to, or null when the chapter has no beats. */
  beat: string | null;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
const mentionRe = (id: string): RegExp => new RegExp(`#${escapeRe(id)}(?![\\w-])`, 'g');

/** Whether one of the beat's builds (skipping malformed ones) selects with `re`. */
const builds = (b: BeatLike, re: RegExp): boolean =>
  (Array.isArray(b.builds) ? b.builds : []).some((s: unknown) => {
    const sel = typeof s === 'object' && s !== null ? (s as { sel?: unknown }).sel : undefined;
    re.lastIndex = 0;
    return typeof sel === 'string' && re.test(sel);
  });

/** The beat whose builds select `#id`, else the registration whose body first mentions it. */
function beatOf(chapterId: string, beats: readonly BeatLike[], motion: string | null, id: string): string | undefined {
  const re = mentionRe(id);
  const built = beats.find((b) => builds(b, re));
  if (built) return `${chapterId}.${built.id}`;
  const regs = motion === null ? [] : beatRegistrations(motion);
  if (regs.length === 0) return undefined;
  re.lastIndex = regs[0]!.at;
  const hit = re.exec(motion!);
  return hit ? regs.filter((r) => r.at <= hit.index).at(-1)!.id : undefined;
}

/** Each scene change with its beat: builds sel first, then #id mentions, then the chapter's first beat. */
export function attribute(chapter: ChapterLike, motion: string | null, changes: readonly SceneChange[]): AttributedChange[] {
  const beats = withIds<BeatLike>(chapter.beats);
  const first = beats[0] ? `${chapter.id}.${beats[0].id}` : null;
  return changes.map((c) => ({ ...c, beat: (c.id === null ? undefined : beatOf(chapter.id, beats, motion, c.id)) ?? first }));
}
