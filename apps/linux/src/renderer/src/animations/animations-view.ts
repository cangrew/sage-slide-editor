// The Animation pane's view model (Direct Building B6.4): the rows of the current beat or of the
// selected element (app-core's B5.1 rows), each with a label, an icon and a detail line. Pure.
// JS rows arrive with the motion slice (E5.2); until then the cues are empty.
import { rowsForBeat, rowsForElement, type AnimationRow, type KnownPresets, type PresetCategory } from '@sage/app-core/animation-model';
import type { CuesResult } from '@sage/app-core/cues-protocol';
import { SpineSnapshot, type SpineChapter } from '@sage/app-core/inspector';
import type { AnimationsState, PresetCardView } from '../../../shared/state/animations.ts';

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
  /** The catalog loaded (isCatalogReady). Until then a preset missing from it is not flagged, since
   *  the catalog is empty rather than incomplete. */
  catalogReady: boolean;
}

const GLYPHS: Readonly<Record<RowIcon, string>> = {
  entrance: '↗', emphasis: '✦', preset: '•', exit: '↘', path: '⤳', js: '{}', unknown: '?', invalid: '!',
};
const CATEGORIES: readonly string[] = ['entrance', 'emphasis', 'exit', 'path'] satisfies PresetCategory[];
const ENTRANCE_EFFECTS: readonly unknown[] = ['in', 'show'];
const NO_CUES: CuesResult = { cues: [], digests: {} };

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

function modeRows({ mode, chapters, ref, elementId, catalog }: PaneInput): AnimationRow[] {
  if (!chapters) return [];
  const spine = new SpineSnapshot(chapters);
  const known = knownPresets(catalog);
  if (mode === 'beat') return ref ? rowsForBeat(spine, NO_CUES, ref, known) : [];
  return elementId ? rowsForElement(spine, NO_CUES, elementId, known) : [];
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
