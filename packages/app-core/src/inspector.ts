// Models behind the inspector, the canvas bridge and the navigator's beat menu (port of
// Inspector.swift; PLAN 5.2, 5.4): the spine as the inspector reads it, field formatting, and
// beat operations as talk.edit ops. The canvas overlay's messages live in inspector-canvas.ts.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { EditOp, NewBeat } from './edit-protocol.ts';
import { jsonEqual } from './json.ts';
import type { Hold } from './talk-folder.ts';

export * from './inspector-canvas.ts';

// The spine (talk.json) as the inspector reads it

export interface SpineBeat {
  id: string;
  label: string;
  notes?: string;
  hold?: number;
  backup?: boolean;
  dark?: boolean;
}

export interface SpineChapter {
  id: string;
  label: string;
  scene?: string;
  motion?: string;
  dark?: boolean;
  private?: boolean;
  backup?: boolean;
  beats: SpineBeat[];
}

const optional = <T extends z.ZodType>(t: T) => t.nullish();
const beatSchema = z.object({
  id: z.string(), label: z.string(),
  notes: optional(z.string()), hold: optional(z.number()), backup: optional(z.boolean()), dark: optional(z.boolean()),
});
const chapterSchema = z.object({
  id: z.string(), label: optional(z.string()), scene: optional(z.string()), motion: optional(z.string()),
  dark: optional(z.boolean()), private: optional(z.boolean()), backup: optional(z.boolean()),
  beats: optional(z.array(beatSchema)),
});
const spineSchema = z.object({ chapters: z.array(chapterSchema) });

/** Drops null and undefined members: absent and null both mean "not set". */
function compact<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v != null)) as T;
}

export interface LocatedBeat {
  readonly chapter: SpineChapter;
  readonly index: number;
  readonly beat: SpineBeat;
}

export class SpineSnapshot {
  readonly chapters: readonly SpineChapter[];

  constructor(chapters: readonly SpineChapter[]) { this.chapters = chapters; }

  /** Parses talk.json text; throws on malformed JSON or a chapter without an id. */
  static parse(text: string): SpineSnapshot {
    const raw = spineSchema.parse(JSON.parse(text));
    return new SpineSnapshot(raw.chapters.map((c) => {
      const { beats, label, ...rest } = c;
      return compact({ ...rest, label: label ?? c.id, beats: (beats ?? []).map((b) => compact(b)) }) as SpineChapter;
    }));
  }

  static tryParse(text: string): SpineSnapshot | undefined {
    try { return SpineSnapshot.parse(text); } catch { return undefined; }
  }

  /** The talk's spine, or undefined when talk.json is missing or malformed. */
  static load(talkRoot: string): SpineSnapshot | undefined {
    try { return SpineSnapshot.parse(readFileSync(join(talkRoot, 'talk.json'), 'utf8')); } catch { return undefined; }
  }

  /** A beat by `chapter.beat` ref, with its chapter and position. */
  locate(ref: string): LocatedBeat | undefined {
    const dot = ref.indexOf('.');
    if (dot === -1) return undefined;
    const chapter = this.chapter(ref.slice(0, dot));
    const beatId = ref.slice(dot + 1);
    const index = chapter?.beats.findIndex((b) => b.id === beatId) ?? -1;
    return chapter && index !== -1 ? { chapter, index, beat: chapter.beats[index]! } : undefined;
  }

  chapter(id: string): SpineChapter | undefined { return this.chapters.find((c) => c.id === id); }

  /** Every beat ref, in talk order. */
  get refs(): string[] { return this.chapters.flatMap((c) => c.beats.map((b) => `${c.id}.${b.id}`)); }

  /** Beats whose spine entry is new or differs between two snapshots. */
  static changedBeats(old: SpineSnapshot | undefined, next: SpineSnapshot): Set<string> {
    const out = new Set<string>();
    if (!old) return out;
    const before = new Map<string, SpineBeat>(old.chapters.flatMap((c) => c.beats.map((b): [string, SpineBeat] => [`${c.id}.${b.id}`, b])));
    for (const c of next.chapters) {
      for (const b of c.beats) {
        const ref = `${c.id}.${b.id}`;
        if (!jsonEqual(before.get(ref), b)) out.add(ref);
      }
    }
    return out;
  }

  /** Beats whose chapter owns one of `paths` (its scene or motion file). */
  beatsTouching(paths: readonly string[]): Set<string> {
    const out = new Set<string>();
    for (const c of this.chapters) {
      const files = [c.scene, c.motion ?? `beats/${c.id}.js`].filter((f): f is string => f !== undefined);
      if (paths.some((p) => files.includes(p))) for (const b of c.beats) out.add(`${c.id}.${b.id}`);
    }
    return out;
  }
}

// Field formatting

const WORDS_PER_MINUTE = 150;
const SECONDS_PER_MINUTE = 60;
const HOLD_PRECISION = 100;
const RELATIVE_PRECISION = 1e6;
const NUMBER_UNITS = ['px', 's', '×', 'x'] as const;

export const InspectorFormat = {
  /** Whole numbers without decimals, others with up to two ("120", "120.5", "0.25"). */
  number(v: number): string {
    if (!Number.isFinite(v)) return '';
    const r = Math.round(v * 100) / 100;
    return Number.isInteger(r) ? String(r) : r.toFixed(2).replace(/0+$/, '');
  },

  /** Parses a number typed into a field: "120", " 120.5 ", "120px", "1.5s", "1,5" (undefined otherwise). */
  parse(text: string): number | undefined {
    let s = text.trim().toLowerCase();
    for (const unit of NUMBER_UNITS) if (s.endsWith(unit)) s = s.slice(0, -unit.length).trim();
    s = s.replace(/,/g, '.');
    if (s === '') return undefined;
    const v = Number(s);
    return Number.isFinite(v) ? v : undefined;
  },

  /** Hold seconds as shown in the inspector ("5.5 s"). */
  seconds(v: number): string { return `${InspectorFormat.number(v)} s`; },

  /** Words in speaker notes (whitespace-separated runs that contain a letter or digit). */
  wordCount(text: string): number {
    return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  },

  /** "142 words · about 1 min" at a speaking rate of 150 words a minute. */
  notesSummary(text: string): string {
    const n = InspectorFormat.wordCount(text);
    const words = n === 1 ? '1 word' : `${n} words`;
    if (n === 0) return words;
    const secs = Math.round((n / WORDS_PER_MINUTE) * SECONDS_PER_MINUTE);
    return secs < SECONDS_PER_MINUTE ? `${words} · about ${secs} s` : `${words} · about ${Math.round(secs / SECONDS_PER_MINUTE)} min`;
  },

  /** A hold after a nudge, never negative, rounded to 0.01 s. */
  nudged(hold: number, delta: number): number {
    return Math.max(0, Math.round((hold + delta) * HOLD_PRECISION) / HOLD_PRECISION);
  },

  /** Each beat's hold relative to its start (= the previous hold), from absolute hold times. */
  relativeHolds(holds: readonly Hold[]): Record<number, number> {
    const out: Record<number, number> = {};
    let prev = 0;
    for (const h of [...holds].sort((a, b) => a.at - b.at)) {
      out[h.index] = Math.round((h.at - prev) * RELATIVE_PRECISION) / RELATIVE_PRECISION;
      prev = h.at;
    }
    return out;
  },
} as const;

// Beat operations (navigator context menu)

const DEFAULT_NEW_BEAT_HOLD = 2;

export const BeatOps = {
  /** A beat id not used in the chapter: `base`, else `base-2`, `base-3`, ... */
  uniqueID(base: string, chapter: SpineChapter): string {
    const used = new Set(chapter.beats.map((b) => b.id));
    if (!used.has(base)) return base;
    let n = 2;
    while (used.has(`${base}-${n}`)) n += 1;
    return `${base}-${n}`;
  },

  insertAfter(ref: string, spine: SpineSnapshot, hold = DEFAULT_NEW_BEAT_HOLD): EditOp | undefined {
    const at = spine.locate(ref);
    if (!at) return undefined;
    const beat: NewBeat = { id: BeatOps.uniqueID('beat', at.chapter), label: 'New beat', hold };
    return { op: 'insertBeat', args: { chapter: at.chapter.id, index: at.index + 1, beat } };
  },

  duplicate(ref: string, spine: SpineSnapshot): EditOp | undefined {
    const at = spine.locate(ref);
    if (!at) return undefined;
    return { op: 'duplicateBeat', args: { ref, newId: BeatOps.uniqueID(at.beat.id, at.chapter), label: `${at.beat.label} (copy)` } };
  },

  delete(ref: string, spine: SpineSnapshot): EditOp | undefined {
    return spine.locate(ref) ? { op: 'deleteBeat', args: { ref } } : undefined;
  },

  /** Up or down by one within the chapter; undefined at the chapter's edge. */
  move(ref: string, delta: number, spine: SpineSnapshot): EditOp | undefined {
    const at = spine.locate(ref);
    if (!at) return undefined;
    const j = at.index + delta;
    if (j < 0 || j >= at.chapter.beats.length) return undefined;
    return { op: 'moveBeat', args: { ref, chapter: at.chapter.id, index: j } };
  },
} as const;
