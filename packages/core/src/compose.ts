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
interface RawBeat { ref: string; hold: number | undefined; builds: readonly unknown[] }
interface RawChapter { id: string; cut: 'main' | 'backup' | 'public'; beats: RawBeat[] }

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const ELEMENT_ID = /^[A-Za-z_][\w-]*$/;

function readChapter(c: unknown, cut: RawChapter['cut'], fallbackId?: string): RawChapter[] {
  if (!isObj(c) || !Array.isArray(c.beats)) return [];
  const id = typeof c.id === 'string' ? c.id : fallbackId;
  if (!id) return [];
  const beats = c.beats.filter(isObj).filter((b) => typeof b.id === 'string').map((b) => ({
    ref: `${id}.${String(b.id)}`,
    hold: typeof b.hold === 'number' ? b.hold : undefined,
    builds: Array.isArray(b.builds) ? b.builds : [],
  }));
  return [{ id, cut: cut === 'main' && c.backup === true ? 'backup' : cut, beats }];
}

/** The spine's chapters, then the public block, each with its cut (main, backup or public). */
function rawChapters(spine: unknown): RawChapter[] {
  if (!isObj(spine) || !Array.isArray(spine.chapters)) throw new EditError('bad-spine', 'talk.json has no chapters array');
  return [...spine.chapters.flatMap((c) => readChapter(c, 'main')), ...readChapter(spine.public, 'public', 'public')];
}

function findBeat(spine: unknown, ref: string): RawBeat {
  const beat = rawChapters(spine).flatMap((c) => c.beats).find((b) => b.ref === ref);
  if (!beat) throw new EditError('no-beat', `no beat "${ref}"`);
  return beat;
}

/** The ref of the first beat of the next chapter in the same cut, or null for a cut's last chapter. */
export function nextChapterStart(spine: unknown, chapterId: string): string | null {
  const chapters = rawChapters(spine);
  const i = chapters.findIndex((c) => c.id === chapterId);
  if (i < 0) throw new EditError('no-chapter', `no chapter "${chapterId}"`);
  const next = chapters.slice(i + 1).find((c) => c.cut === chapters[i]!.cut && c.beats.length > 0);
  return next ? next.beats[0]!.ref : null;
}

function lifetimeStep(id: string, preset: string, hold: number | undefined): Json {
  return { sel: `#${id}`, t: 0, preset, dur: Math.min(LIFETIME_DUR, hold ?? LIFETIME_DUR) };
}

const appendStep = (beat: RawBeat, step: Json): BuildsEdit => ({ op: 'setBuilds', args: { ref: beat.ref, builds: [...beat.builds, step] } });

/**
 * The default lifetime of a new element: a fade entrance at t 0 of the beat, and a fade-out at the
 * first beat of the next chapter in the same cut. A cut's last chapter gets no exit.
 */
export function insertLifetimeOps(spine: unknown, ref: string, id: string): BuildsEdit[] {
  if (!ELEMENT_ID.test(id)) throw new EditError('bad-id', `"${id}" is not a valid element id`);
  const beat = findBeat(spine, ref);
  const exitRef = nextChapterStart(spine, ref.slice(0, ref.indexOf('.')));
  const exitBeat = exitRef === null ? null : findBeat(spine, exitRef);
  return [
    appendStep(beat, lifetimeStep(id, ENTRANCE_PRESET, beat.hold)),
    ...(exitBeat ? [appendStep(exitBeat, lifetimeStep(id, EXIT_PRESET, exitBeat.hold))] : []),
  ];
}

const selParts = (sel: string) => sel.split(',').map((p) => p.trim());

/** Whether one selector of a list targets #id itself or a descendant of it (not a sibling). */
function partTargets(part: string, id: string): boolean {
  const head = `#${id}`;
  if (!part.startsWith(head)) return false;
  const rest = part.slice(head.length);
  return rest === '' || /^\s*>/.test(rest) || /^\s+[^\s+~]/.test(rest);
}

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
    const copied = parts.flatMap((p) => {
      const old = olds.find((o) => partTargets(p, o));
      return old === undefined ? [] : [`#${idMap[old]}${p.slice(old.length + 1)}`];
    });
    return copied.length ? [step, { ...step, sel: copied.join(', ') }] : null;
  });
}
