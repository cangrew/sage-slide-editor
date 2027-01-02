// compose.ts: pure step builders for an element's lifetime (A7). They read the raw talk.json value
// and return plain {op, args} leaf edits, so talk.compose and in-process callers emit the same
// bytes. Editing an existing entrance or exit is B5.2's job, not this module's.
import { EditError } from './patch.ts';

/** A setBuilds leaf edit; builds null removes the beat's builds key. */
export interface BuildsEdit { op: 'setBuilds'; args: { ref: string; builds: unknown[] | null } }
export interface FoundStep { ref: string; index: number; step: Readonly<Record<string, unknown>> }

export const ENTRANCE_PRESET = 'fade';
export const EXIT_PRESET = 'fade-out';
/** The default entrance and exit length, clamped to an explicit hold. */
export const LIFETIME_DUR = 0.6;

type Json = Record<string, unknown>;
type Cut = 'main' | 'backup' | 'public';
interface RawBeat { ref: string; cut: Cut; hold: number | undefined; builds: readonly unknown[] }
interface RawChapter { id: string; cut: Cut; beats: RawBeat[] }

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const ELEMENT_ID = /^[A-Za-z_][\w-]*$/;

function readChapter(c: unknown, cut: RawChapter['cut'], fallbackId?: string): RawChapter[] {
  if (!isObj(c) || !Array.isArray(c.beats)) return [];
  const id = typeof c.id === 'string' ? c.id : fallbackId;
  if (!id) return [];
  const chapterCut = cut === 'main' && c.backup === true ? 'backup' : cut;
  const beats = firstById(c.beats.filter(isObj).filter((b) => typeof b.id === 'string').map((b) => ({
    id: String(b.id),
    ref: `${id}.${String(b.id)}`,
    // Like the runtime: a beat is backup when it or its chapter is.
    cut: chapterCut === 'main' && b.backup === true ? 'backup' as const : chapterCut,
    hold: typeof b.hold === 'number' ? b.hold : undefined,
    builds: Array.isArray(b.builds) ? b.builds : [],
  })));
  return [{ id, cut: chapterCut, beats }];
}

/** Keep the first of each id, as edit-spine locate() resolves a ref. */
const firstById = <T extends { id: string }>(xs: T[]) => xs.filter((x, i) => xs.findIndex((y) => y.id === x.id) === i);

/**
 * The spine's chapters, then the public block, each with its cut (main, backup or public). A
 * repeated chapter or beat id is skipped, since setBuilds can only reach the first one.
 */
function rawChapters(spine: unknown): RawChapter[] {
  if (!isObj(spine) || !Array.isArray(spine.chapters)) throw new EditError('bad-spine', 'talk.json has no chapters array');
  return firstById([...spine.chapters.flatMap((c) => readChapter(c, 'main')), ...readChapter(spine.public, 'public', 'public')]);
}

function findBeat(spine: unknown, ref: string): RawBeat {
  const beat = rawChapters(spine).flatMap((c) => c.beats).find((b) => b.ref === ref);
  if (!beat) throw new EditError('no-beat', `no beat "${ref}"`);
  return beat;
}

/**
 * The ref of the first beat in a later chapter whose cut is cut (by default the chapter's), or
 * null for a cut's last chapter. Private chapters count as main: the public build, which drops
 * them, is not modelled here.
 */
export function nextChapterStart(spine: unknown, chapterId: string, cut?: Cut): string | null {
  const chapters = rawChapters(spine);
  const i = chapters.findIndex((c) => c.id === chapterId);
  if (i < 0) throw new EditError('no-chapter', `no chapter "${chapterId}"`);
  const want = cut ?? chapters[i]!.cut;
  return chapters.slice(i + 1).flatMap((c) => c.beats).find((b) => b.cut === want)?.ref ?? null;
}

function lifetimeStep(id: string, preset: string, hold: number | undefined): Json {
  return { sel: `#${id}`, t: 0, preset, dur: Math.max(0, Math.min(LIFETIME_DUR, hold ?? LIFETIME_DUR)) };
}

const appendStep = (beat: RawBeat, step: Json): BuildsEdit => ({ op: 'setBuilds', args: { ref: beat.ref, builds: [...beat.builds, step] } });

/**
 * The default lifetime of a new element: a fade entrance at t 0 of the beat, and a fade-out at the
 * first beat of the next chapter in the same cut. A cut's last chapter gets no exit.
 */
export function insertLifetimeOps(spine: unknown, ref: string, id: string): BuildsEdit[] {
  if (!ELEMENT_ID.test(id)) throw new EditError('bad-id', `"${id}" is not a valid element id`);
  const beat = findBeat(spine, ref);
  const exitRef = nextChapterStart(spine, ref.slice(0, ref.indexOf('.')), beat.cut);
  const exitBeat = exitRef === null ? null : findBeat(spine, exitRef);
  return [
    appendStep(beat, lifetimeStep(id, ENTRANCE_PRESET, beat.hold)),
    ...(exitBeat ? [appendStep(exitBeat, lifetimeStep(id, EXIT_PRESET, exitBeat.hold))] : []),
  ];
}

/** The index of the first char at or after from, outside parens, brackets and quotes, that stop accepts. */
function scanTop(s: string, from: number, stop: (ch: string) => boolean): number {
  let depth = 0;
  let quote = '';
  for (let i = from; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === '\\') i++;
    else if (quote) quote = ch === quote ? '' : quote;
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (depth === 0 && stop(ch)) return i;
  }
  return s.length;
}

/** A selector list split on its top-level commas only. */
function selParts(sel: string): string[] {
  const parts: string[] = [];
  for (let start = 0; start <= sel.length;) {
    const end = scanTop(sel, start, (ch) => ch === ',');
    parts.push(sel.slice(start, end).trim());
    start = end + 1;
  }
  return parts;
}

/** The top-level '#' positions of a selector. */
function hashes(part: string): number[] {
  const out: number[] = [];
  for (let i = scanTop(part, 0, (ch) => ch === '#'); i < part.length; i = scanTop(part, i + 1, (ch) => ch === '#')) out.push(i);
  return out;
}

/** The raw id after the '#' at i; a CSS escape continues it, so '#box\\.x' is not #box. */
function idToken(part: string, i: number): string {
  let j = i + 1;
  while (j < part.length && (part[j] === '\\' || /[\w-]/.test(part[j]!))) j += part[j] === '\\' ? 2 : 1;
  return part.slice(i + 1, Math.min(j, part.length));
}

/**
 * Where one selector of a list names #id in a top-level compound that targets the element itself
 * or a descendant of it (not a sibling), or -1.
 */
function idAt(part: string, id: string): number {
  for (const i of hashes(part)) {
    if (idToken(part, i) !== id) continue;
    const after = i + id.length + 1;
    const compoundEnd = scanTop(part, after, (ch) => /[\s>+~]/.test(ch));
    if (!/^\s*[+~]/.test(part.slice(compoundEnd))) return i;
  }
  return -1;
}

/** The part with every top-level mapped id replaced. */
function mapIds(part: string, idMap: Readonly<Record<string, string>>): string {
  let out = '', last = 0;
  for (const i of hashes(part)) {
    const old = idToken(part, i);
    if (!Object.hasOwn(idMap, old)) continue;
    out += `${part.slice(last, i + 1)}${idMap[old]}`;
    last = i + 1 + old.length;
  }
  return out + part.slice(last);
}

const partTargets = (part: string, id: string) => idAt(part, id) >= 0;
const targetsAny = (part: string, ids: readonly string[]) => ids.some((id) => partTargets(part, id));
const selOf = (step: unknown) => (isObj(step) && typeof step.sel === 'string' ? step.sel : null);

/** Every step whose selector targets one of the ids or a descendant of one. */
export function findSteps(spine: unknown, ids: readonly string[]): FoundStep[] {
  return rawChapters(spine).flatMap((c) => c.beats).flatMap((b) => b.builds.flatMap((step, index) => {
    const sel = selOf(step);
    return sel !== null && selParts(sel).some((p) => targetsAny(p, ids)) ? [{ ref: b.ref, index, step: step as Json }] : [];
  }));
}

/** One setBuilds edit per beat whose steps the rewrite changes, in spine order. */
function rewriteBuilds(spine: unknown, rewrite: (step: Json, parts: string[]) => unknown[] | null): BuildsEdit[] {
  return rawChapters(spine).flatMap((c) => c.beats).flatMap((b) => {
    let changed = false;
    const builds = b.builds.flatMap((step) => {
      const sel = selOf(step);
      const out = sel === null ? null : rewrite(step as Json, selParts(sel));
      if (out === null) return [step];
      changed = true;
      return out;
    });
    if (changed && !b.builds.every(isObj)) throw new EditError('bad-builds', `beat "${b.ref}" has a build step that is not a plain JSON object`);
    return changed ? [{ op: 'setBuilds' as const, args: { ref: b.ref, builds: builds.length ? builds : null } }] : [];
  });
}

/** Remove the steps of the ids and their descendants; a selector list keeps its other parts. */
export function removeStepsOps(spine: unknown, ids: readonly string[]): BuildsEdit[] {
  return rewriteBuilds(spine, (step, parts) => {
    const keep = parts.filter((p) => !targetsAny(p, ids));
    if (keep.length === parts.length) return null;
    return keep.length ? [{ ...step, sel: keep.join(', ') }] : [];
  });
}

/** Copy each step of the mapped ids (and their descendants) right after its original, with the new ids. */
export function copyStepsOps(spine: unknown, idMap: Readonly<Record<string, string>>): BuildsEdit[] {
  const olds = Object.keys(idMap);
  const bad = Object.values(idMap).find((id) => !ELEMENT_ID.test(id));
  if (bad !== undefined) throw new EditError('bad-id', `"${bad}" is not a valid element id`);
  return rewriteBuilds(spine, (step, parts) => {
    const copied = parts.filter((p) => targetsAny(p, olds)).map((p) => mapIds(p, idMap));
    return copied.length ? [step, { ...step, sel: copied.join(', ') }] : null;
  });
}

/** Point every step whose selector is exactly #id at sel instead, as a connector's heads join its path's steps. */
export function retargetStepsOps(spine: unknown, id: string, sel: string): BuildsEdit[] {
  return rewriteBuilds(spine, (step) => (step.sel === `#${id}` ? [{ ...step, sel }] : null));
}
