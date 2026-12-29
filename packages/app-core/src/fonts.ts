// Google fonts for the open talk, for any control that sets a font (the theme editor's font
// roles, and a per-element font control in the canvas format bar; port of Fonts.swift):
//
//     const fonts = new FontEmbedder(service, edits);
//     const hits = await fonts.search('lora');
//     const r = await fonts.embed(hits[0].id, { weights: [400, 700] });
//     // r.fontFamily === 'Lora, Georgia, "Times New Roman", serif': set it as the element's font-family
//
// `embed` downloads the woff2 files into the talk's assets/fonts, adds their @font-face rules to
// theme.css (fonts.add) and rebuilds; it is undoable ("Undo Add Font").

import { EditSession } from './edit-session.ts';
import type { EditResult } from './edit-protocol.ts';
import type { FontInfo, FontsAddResult, EmbeddedFont, ThemeService } from './theme-protocol.ts';

export type FontRoleName = 'display' | 'body' | 'mono';

/** The part of EditSession these models use: runs an edit made through another method. */
export interface OtherEditRunner {
  performOther<R>(title: string, work: () => Promise<R>, edit: (result: R) => EditResult): Promise<R>;
}

/** The text for a failure in a status line. */
export const describeEditError = (error: unknown): string => EditSession.describe(error);

const DEFAULT_SEARCH_LIMIT = 60;
const DEFAULT_HEADING_WEIGHT = 700;
const BODY_WEIGHTS = [400, 500, 600, 700];
const MONO_WEIGHTS = [400, 600];
const REGULAR = 400;

/**
 * The weights a role should embed, of those the family has: display the heading weight (and
 * one below), body 400 to 700, mono 400 and 600.
 */
export function fontWeightsFor(role: FontRoleName, font: FontInfo, headingWeight = DEFAULT_HEADING_WEIGHT): number[] {
  const wanted = role === 'display' ? [headingWeight - 100, headingWeight] : role === 'body' ? BODY_WEIGHTS : MONO_WEIGHTS;
  const have = wanted.filter((w) => font.weights.includes(w));
  if (have.length > 0) return have;
  // Nearest available to the main weight.
  const main = role === 'display' ? headingWeight : REGULAR;
  const nearest = font.weights.reduce<number | undefined>(
    (best, w) => (best === undefined || Math.abs(w - main) < Math.abs(best - main) ? w : best),
    undefined,
  );
  return [nearest ?? REGULAR];
}

/** A CSS fallback list for a catalog category (as the sidecar's fonts.add uses). */
export function fontFallbackFor(category: string): string {
  switch (category) {
    case 'serif': return 'Georgia, "Times New Roman", serif';
    case 'monospace': return 'Menlo, ui-monospace, monospace';
    case 'handwriting': return 'cursive';
    default: return 'system-ui, -apple-system, sans-serif';
  }
}

export class FontEmbedder {
  constructor(readonly service: ThemeService, readonly edits?: OtherEditRunner) {}

  /** Families matching `query` (empty: a suggested list), best first. */
  async search(query: string, options: { category?: string; limit?: number } = {}): Promise<FontInfo[]> {
    const { category, limit = DEFAULT_SEARCH_LIMIT } = options;
    return (await this.service.searchFonts({ query, ...(category !== undefined ? { category } : {}), limit })).fonts;
  }

  /** Embeds a family into the open talk; `fontFamily` in the result is the CSS value to use. */
  embed(id: string, options: { family?: string; weights?: number[]; styles?: ('normal' | 'italic')[] } = {}): Promise<FontsAddResult> {
    const { family, weights, styles } = options;
    const params = { id, ...(weights !== undefined ? { weights } : {}), ...(styles !== undefined ? { styles } : {}) };
    const work = () => this.service.addFont(params);
    if (!this.edits) return work();
    return this.edits.performOther(`Add Font ${family !== undefined ? `“${family}”` : id}`, work, (r) => r.edit);
  }

  /** The fonts embedded in the open talk. */
  async embedded(): Promise<EmbeddedFont[]> {
    return (await this.service.listFonts()).fonts;
  }
}

// FontPickerModel: the search behind a font picker (type to search the catalog, debounced).

export const FONT_CATEGORIES: readonly string[] = ['sans-serif', 'serif', 'display', 'handwriting', 'monospace'];
const DEFAULT_DEBOUNCE_MS = 200;

export interface FontPickerState {
  readonly query: string;
  readonly category: string | undefined;
  readonly results: readonly FontInfo[];
  readonly searching: boolean;
  readonly error: string | undefined;
}

export class FontPickerModel {
  private current: FontPickerState = { query: '', category: undefined, results: [], searching: false, error: undefined };
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly debounceMs: number;

  constructor(private readonly service: () => ThemeService | undefined, options: { debounceMs?: number } = {}) {
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  }

  get state(): FontPickerState { return this.current; }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private update(patch: Partial<FontPickerState>): void {
    this.current = { ...this.current, ...patch };
    for (const l of [...this.listeners]) l();
  }

  setQuery(query: string): void {
    if (query === this.current.query) return;
    this.update({ query });
    this.scheduleSearch(this.debounceMs);
  }

  setCategory(category: string | undefined): void {
    if (category === this.current.category) return;
    this.update({ category });
    this.scheduleSearch(0);
  }

  /** Runs the search now (the first load, the suggested list). */
  start(): void { this.scheduleSearch(0); }

  /** Cancels a search that is waiting out its debounce. */
  dispose(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private scheduleSearch(waitMs: number): void {
    this.dispose();
    const { query, category } = this.current;
    this.timer = setTimeout(() => { this.timer = undefined; void this.run(query, category); }, waitMs);
  }

  /** Searches and publishes the results (awaitable from tests). */
  async run(query: string, category: string | undefined): Promise<void> {
    const service = this.service();
    if (!service) {
      this.update({ error: 'Open a talk to search Google Fonts.', results: [] });
      return;
    }
    this.update({ searching: true });
    try {
      const r = await service.searchFonts({ query, ...(category !== undefined ? { category } : {}), limit: DEFAULT_SEARCH_LIMIT });
      if (query !== this.current.query || category !== this.current.category) return; // a newer search is under way
      this.update({ results: r.fonts, error: r.catalog === 'stale' ? 'Offline: showing the cached catalog.' : undefined });
    } catch (e) {
      this.update({ error: describeEditError(e) });
    } finally {
      this.update({ searching: false });
    }
  }
}
