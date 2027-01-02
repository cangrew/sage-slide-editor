// The Animation pane's view model (Direct Building B6.4, B6.5): the rows of the current beat or of
// the selected element (app-core's B5.1 rows, JS rows from the motion slice), each with a label, an
// icon, a detail line, its timeline bar (B5.3) and its actions. Pure.
import {
  rowsForBeat, rowsForElement, timelineFor, type AnimationRow, type CueLock, type JsRow, type KnownPresets, type PresetCategory,
} from '@sage/app-core/animation-model';
import type { Cue, CuesResult } from '@sage/app-core/cues-protocol';
import { SpineSnapshot, type SpineChapter } from '@sage/app-core/inspector';
import type { Hold } from '@sage/app-core/talk-folder';
import type { Command, CommandOf } from '../../../shared/commands.ts';
import type { AnimationsState, PresetCardView } from '../../../shared/state/animations.ts';
import { ROWS_STALE, toBuildBlocker } from '../../../shared/commands/motion.ts';

export type PaneMode = 'beat' | 'element';
export type RowIcon = PresetCategory | 'preset' | 'js' | 'unknown' | 'invalid';

export interface RowView {
  key: string;
  label: string;
  icon: RowIcon;
  glyph: string;
  /** The target, and why the row is odd when it is. */
  detail: string;
  /** A JS row: shown, not edited here. */
  locked: boolean;
}

export interface PaneInput {
  mode: PaneMode;
  chapters: readonly SpineChapter[] | null;
  /** The current beat (`chapter.beat`). */
  ref: string | null;
  /** The element selected on the canvas. */
  elementId: string | null;
  catalog: readonly PresetCardView[];
  /** The talk's motion rows (AppState['motion'].cues). */
  cues?: readonly Cue[];
  /** The catalog loaded (isCatalogReady). Until then a preset missing from it is not flagged, since
   *  the catalog is empty rather than incomplete. */
  catalogReady: boolean;
}

const GLYPHS: Readonly<Record<RowIcon, string>> = {
  entrance: '↗', emphasis: '✦', preset: '•', exit: '↘', path: '⤳', js: '{}', unknown: '?', invalid: '!',
};
const CATEGORIES: readonly string[] = ['entrance', 'emphasis', 'exit', 'path'] satisfies PresetCategory[];
const ENTRANCE_EFFECTS: readonly unknown[] = ['in', 'show'];

const isCategory = (c: string): c is PresetCategory => CATEGORIES.includes(c);

/** The catalog by preset id, for the rows' categories. presets.list validates each category against
 *  the four kinds, so the filter only narrows the type and never drops a real preset. */
export function knownPresets(catalog: readonly PresetCardView[]): KnownPresets {
  return new Map(catalog.flatMap((p) => (isCategory(p.category) ? [[p.id, p.category] as const] : [])));
}

function rowIcon(row: AnimationRow): RowIcon {
  if (row.origin === 'js') return 'js';
  if (row.invalid) return 'invalid';
  if (row.unknownPreset) return 'unknown';
  if (row.category) return row.category;
  if (row.preset !== undefined) return 'preset';
  const { effect } = row.step as { effect?: unknown };
  return ENTRANCE_EFFECTS.includes(effect) ? 'entrance' : 'exit';
}

export function rowView(row: AnimationRow): RowView {
  const icon = rowIcon(row);
  const target = row.sel ?? 'no target';
  const detail = icon === 'unknown' ? `${target}, missing preset` : target;
  return { key: rowKey(row), label: row.label, icon, glyph: GLYPHS[icon], detail, locked: row.origin === 'js' };
}

/** One call site can record several cues (a helper run with two selectors), so a JS key carries the cue key too. */
function rowKey(row: AnimationRow): string {
  if (row.origin === 'build') return `build:${row.beat}:${row.index}`;
  const { file, range, key } = row.cue;
  return `js:${row.beat}:${file ?? ''}:${range?.[0] ?? ''}:${key?.method ?? ''}:${key?.sel ?? ''}:${key?.nth ?? 0}`;
}

/** A successful presets.list always carries the built-ins, so an empty catalog means a failed or no load. */
export const isCatalogReady = (a: Pick<AnimationsState, 'catalog' | 'loading' | 'status'>, canEdit: boolean): boolean =>
  canEdit && !a.loading && a.catalog.length > 0;

/** The rows the pane lists: the beat's in beat mode, the element's (every beat) in element mode. */
export function paneRows(input: PaneInput): AnimationRow[] {
  const names = new Map(input.catalog.map((p) => [p.id, p.name]));
  return modeRows(input).map((r) => {
    if (r.origin !== 'build') return r;
    const label = (r.preset !== undefined && names.get(r.preset)) || r.label;
    return { ...r, label, unknownPreset: input.catalogReady && r.unknownPreset };
  });
}

function modeRows({ mode, chapters, ref, elementId, catalog, cues = [] }: PaneInput): AnimationRow[] {
  if (!chapters) return [];
  const spine = new SpineSnapshot(chapters);
  const known = knownPresets(catalog);
  const result = cuesResult(cues);
  if (mode === 'beat') return ref ? rowsForBeat(spine, result, ref, known) : [];
  return elementId ? rowsForElement(spine, result, elementId, known) : [];
}

const cuesResult = (cues: readonly Cue[]): CuesResult => ({ cues: [...cues], digests: {} });

/** A row's bar as percentages of its beat's timeline; start is in beat-relative seconds. */
export interface BarGeometry { left: number; width: number; start: number; exact: boolean }

/** The narrowest bar drawn, in percent, so an instant step stays visible. */
const MIN_BAR_WIDTH = 2;
const percent = (v: number, end: number): number => (end > 0 ? (v / end) * 100 : 0);

/** Each listed row's bar by row key. A beat's timeline spans all of its rows, so an element's step
 *  anchors and scales as it does in beat mode; a row that does not play has none. */
export function paneBars(rows: readonly AnimationRow[], { chapters, catalog, cues = [] }: Pick<PaneInput, 'chapters' | 'catalog' | 'cues'>): ReadonlyMap<string, BarGeometry> {
  if (!chapters) return new Map();
  const spine = new SpineSnapshot(chapters);
  const known = knownPresets(catalog);
  const result = cuesResult(cues);
  const listed = new Set(rows.map((r) => rowView(r).key));
  const beats = [...new Set(rows.map((r) => r.beat))];
  return new Map(beats.flatMap((beat) => {
    const { bars, end } = timelineFor(beat, rowsForBeat(spine, result, beat, known), result);
    return bars.flatMap((b) => {
      const key = rowView(b.row).key;
      if (!listed.has(key)) return [];
      return [[key, {
        left: percent(b.start, end), width: Math.max(MIN_BAR_WIDTH, percent(b.end - b.start, end)), start: b.start, exact: b.exact,
      }] as const];
    });
  }));
}

export interface RowActions {
  up: CommandOf<'anim.move'> | null;
  down: CommandOf<'anim.move'> | null;
  remove: CommandOf<'anim.remove'>;
  /** Seeks to the step's start and plays to the beat's hold. */
  play: Command[];
}

export interface ActionContext {
  chapters: readonly SpineChapter[] | null;
  holds: readonly Hold[];
  /** The step's beat-relative start (its bar's). */
  start: number;
}

/** The film time a beat starts at: the hold before its own in film order (tied times included),
 *  else 0. */
function beatStart(holds: readonly Hold[], beat: string): number | null {
  const own = holds.findIndex((h) => h.beat === beat);
  if (own < 0) return null;
  return holds[own - 1]?.at ?? 0;
}

/** A build row's up, down, remove and Play-from commands; a JS row has none (it is read-only). */
export function rowActions(row: AnimationRow, { chapters, holds, start }: ActionContext): RowActions | null {
  if (row.origin === 'js') return null;
  const { beat: ref, index } = row;
  const count = (chapters && new SpineSnapshot(chapters).locate(ref)?.beat.builds?.length) ?? 0;
  const move = (to: number): CommandOf<'anim.move'> | null => (to >= 0 && to < count ? { type: 'anim.move', ref, from: index, to } : null);
  const at = beatStart(holds, ref);
  return {
    up: move(index - 1), down: move(index + 1), remove: { type: 'anim.remove', ref, index },
    play: at === null ? [] : [{ type: 'film.seek', t: at + start }, { type: 'film.next' }],
  };
}

/** Why a literal JS row's Move to Builds is disabled, or null (E6.2). */
export function moveBlocker(cue: Cue, motion: { cues: readonly Cue[]; stale?: boolean }, chapters: readonly SpineChapter[] | null): string | null {
  if (motion.stale) return ROWS_STALE;
  const beat = chapters ? new SpineSnapshot(chapters).locate(cue.beat)?.beat : undefined;
  if (!beat) return `There is no beat ${cue.beat}.`;
  if (beat.malformedBuilds !== undefined) return `The builds of ${cue.beat} are not a list; fix talk.json first.`;
  return toBuildBlocker(cue, motion.cues, beat.builds ?? []);
}

const LOCK_REASONS: Readonly<Record<CueLock, string>> = {
  loop: 'Runs in a loop', conditional: 'Runs only under a condition', helper: 'Made by a helper function',
  absolute: 'Timed on the film clock', computed: 'Computes its values', unparsed: 'Could not be read',
};

/** Why a JS row is read-only here, with the file it lives in. */
export function lockReason(row: JsRow): string {
  const where = row.cue.file ?? 'the talk\'s code';
  return row.lock ? `${LOCK_REASONS[row.lock]} in ${where}` : `Written in ${where}`;
}

/** claude.askAbout's limits on a cue's selector and lock reason. */
const MAX_ASK_SEL = 512;
const MAX_ASK_REASON = 1000;
const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** Ask Claude about a JS row: the cue topic with its beat, call, target, lock reason and source line
 *  (the call's frame in the motion file; a helper's loc points into lib/). */
export function askClaude(row: JsRow): CommandOf<'claude.askAbout'> {
  const { file, loc, beatLoc } = row.cue;
  const at = beatLoc ?? loc;
  const id = animTarget(row.sel?.startsWith('#') ? { id: row.sel.slice(1) } : null);
  const cue = {
    beat: row.beat, method: row.method, sel: clip(row.sel ?? row.cue.targets[0] ?? 'unknown', MAX_ASK_SEL),
    reason: clip(lockReason(row), MAX_ASK_REASON),
    ...(file !== undefined ? { file } : {}), ...(file !== undefined && at?.file === file ? { line: at.line } : {}),
  };
  return { type: 'claude.askAbout', topic: 'cue', beat: row.beat, ...(id ? { id } : {}), cue };
}

/** A plain CSS identifier (canvas.js stepClass's rule). An unnamed element's address (`g1>div.t`) and
 *  ids CSS reads differently (`1box`, `hero.title`, `a b`) fail it, since a step's `sel` is `#id`. */
const PLAIN_ID = /^[A-Za-z_][\w-]*$/;

/** The element id animations can target, or null. */
export function animTarget(selection: { id: string } | null | undefined): string | null {
  return selection && PLAIN_ID.test(selection.id) ? selection.id : null;
}

export const beatRowCount = (chapters: readonly SpineChapter[] | null, ref: string, catalog: readonly PresetCardView[]): number =>
  paneRows({ mode: 'beat', chapters, ref, elementId: null, catalog, catalogReady: false }).length;
