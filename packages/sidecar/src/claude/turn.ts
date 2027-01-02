// turn.ts: records the before-text of every talk file Claude writes during one turn, so the
// turn can later be attributed and inverted. Inert until the session wires it (F4.3).
// It also folds each finished turn into the per-file Claude write log (F7.2).
import { createHash } from 'node:crypto';
import { makeEdit, type Patch } from '@sage/core';

/** Per-file cap on before or after text, in bytes. */
export const FILE_CAP = 2 * 1024 * 1024;
/** Cap on all before and after text kept for one turn, in bytes. */
export const TURN_CAP = 16 * 1024 * 1024;

/** Most steps the write log keeps per file. */
export const LOG_STEPS = 50;
/** Most patch text (UTF-8 bytes) the write log keeps per file. */
export const LOG_BYTES = 4 * 1024 * 1024;
/** Most patch text the write log keeps across all files; the least recently written go first. */
export const LOG_TOTAL = 8 * LOG_BYTES;

export type OtherWriter = 'app' | 'external';
export type ExcludeReason = 'mixed' | 'created' | 'tooLarge' | 'binary' | 'external';
/**
 * Reads a talk-relative file, or null when it is missing. Return 'tooLarge' for a file over
 * FILE_CAP (found with a stat) so it is never read whole. A throw is recorded, not rethrown.
 */
export type ReadFile = (rel: string) => Buffer | null | 'tooLarge';

export interface TurnFile { rel: string; before: string | null; after: string | null }
export interface Excluded { rel: string; reason: ExcludeReason }
/**
 * `files` holds every text file Claude wrote (a created one has before null); `excluded` lists
 * the files an inverse must not touch, with the reason. A created file appears in both.
 */
export interface TurnRecord { turn: string | null; files: TurnFile[]; excluded: Excluded[] }

type Text = { ok: true; text: string | null; bytes: number } | { ok: false; reason: 'tooLarge' | 'binary' };
interface Entry { before: Text; mixed: boolean }

// ignoreBOM keeps a leading BOM in the text, so restoring `before` writes back the same bytes.
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Reads a file without throwing; an unreadable file counts as binary (not readable as text). */
function readText(read: ReadFile, rel: string): Text {
  try {
    return asText(read(rel));
  } catch {
    return { ok: false, reason: 'binary' };
  }
}

/** Decodes a file as text within the per-file cap; NUL bytes or invalid UTF-8 count as binary. */
function asText(buf: Buffer | null | 'tooLarge'): Text {
  if (buf === null) return { ok: true, text: null, bytes: 0 };
  if (buf === 'tooLarge' || buf.length > FILE_CAP) return { ok: false, reason: 'tooLarge' };
  if (buf.includes(0)) return { ok: false, reason: 'binary' };
  try {
    return { ok: true, text: utf8.decode(buf), bytes: buf.length };
  } catch {
    return { ok: false, reason: 'binary' };
  }
}

type Kept = { before: string | null; after: string | null; bytes: number } | { reason: ExcludeReason };

/** Decides whether one captured file is kept, given the bytes left in the turn budget. */
function keep({ before, mixed }: Entry, readAfter: () => Text, room: number): Kept {
  if (mixed) return { reason: 'mixed' };
  if (!before.ok) return { reason: before.reason };
  const after = readAfter();
  if (!after.ok) return { reason: after.reason };
  const bytes = before.bytes + after.bytes;
  if (bytes > room) return { reason: 'tooLarge' };
  return { before: before.text, after: after.text, bytes };
}

export class ClaudeTurnRecorder {
  private turn: string | null = null;
  private entries = new Map<string, Entry>();
  private others = new Map<string, OtherWriter>();
  private captured = 0;

  constructor(private readonly read: ReadFile) {}

  begin(turn: string): void {
    this.reset();
    this.turn = turn;
  }

  /** Captures the before-text on the first 'pre' for `rel` in this turn; later calls are no-ops. */
  before(rel: string): void {
    if (this.turn === null || this.entries.has(rel)) return;
    const text = readText(this.read, rel);
    const fits = !text.ok || this.captured + text.bytes <= TURN_CAP;
    const before: Text = fits ? text : { ok: false, reason: 'tooLarge' };
    if (before.ok) this.captured += before.bytes;
    this.entries = new Map(this.entries).set(rel, { before, mixed: this.others.has(rel) });
  }

  /** A write by someone other than Claude, before or after its capture: the file becomes mixed. */
  noteOther(rel: string, who: OtherWriter): void {
    if (this.turn === null) return;
    const seen = this.others.get(rel);
    this.others = new Map(this.others).set(rel, seen === 'external' ? seen : who);
    const entry = this.entries.get(rel);
    if (entry) this.entries = new Map(this.entries).set(rel, { ...entry, mixed: true });
  }

  /** The digest of `rel`'s before-text when only Claude has written it this turn, else null. */
  cleanBefore(rel: string): string | null {
    const entry = this.entries.get(rel);
    if (!entry || entry.mixed || !entry.before.ok || entry.before.text === null) return null;
    return textDigest(entry.before.text);
  }

  /** Reads every captured file's after-text, classifies the files and resets the recorder. */
  finish(readAfter: ReadFile): TurnRecord {
    const record = this.peek(readAfter);
    this.reset();
    return record;
  }

  /** The turn so far as finish would record it, without ending it (talk.revert mid-turn). */
  peek(readAfter: ReadFile): TurnRecord {
    const record: TurnRecord = { turn: this.turn, files: [], excluded: [] };
    let total = 0;
    for (const [rel, entry] of this.entries) {
      const kept = keep(entry, () => readText(readAfter, rel), TURN_CAP - total);
      if ('reason' in kept) {
        record.excluded.push({ rel, reason: kept.reason });
        continue;
      }
      if (kept.before === null && kept.after === null) continue; // announced but never written
      total += kept.bytes;
      record.files.push({ rel, before: kept.before, after: kept.after });
      if (kept.before === null) record.excluded.push({ rel, reason: 'created' });
    }
    for (const [rel, who] of this.others) {
      if (who === 'external' && !this.entries.has(rel)) record.excluded.push({ rel, reason: 'external' });
    }
    return record;
  }

  private reset(): void {
    this.turn = null;
    this.entries = new Map();
    this.others = new Map();
    this.captured = 0;
  }
}

/** The sha256 of a file's bytes (a text hashes as its UTF-8 bytes, so both forms agree). */
export const textDigest = (content: string | Buffer): string => createHash('sha256').update(content).digest('hex');

/** One Claude write to a file: the minimized patch that takes the `from` digest to the `to` digest. */
export interface LogStep { from: string; to: string; patch: Patch }
/** Per file, Claude's writes oldest first; consecutive steps chain (each `from` is the previous `to`). */
export type WriteLog = ReadonlyMap<string, readonly LogStep[]>;

const stepBytes = (steps: readonly LogStep[]): number => steps.reduce((n, s) => n + Buffer.byteLength(s.patch.newText), 0);

/** Drops the oldest steps until the list fits LOG_STEPS and `cap` bytes. */
function capSteps(steps: readonly LogStep[], cap = LOG_BYTES): readonly LogStep[] {
  let kept = steps.slice(-LOG_STEPS);
  let bytes = stepBytes(kept);
  while (kept.length && bytes > cap) {
    bytes -= Buffer.byteLength(kept[0]!.patch.newText);
    kept = kept.slice(1);
  }
  return kept;
}

/** Trims the least recently written files (first in map order) until the log fits LOG_TOTAL. */
function capTotal(log: Map<string, readonly LogStep[]>): Map<string, readonly LogStep[]> {
  let over = [...log.values()].reduce((n, steps) => n + stepBytes(steps), 0) - LOG_TOTAL;
  const next = new Map(log);
  for (const [rel, steps] of log) {
    if (over <= 0) break;
    const bytes = stepBytes(steps);
    const kept = capSteps(steps, bytes - over);
    over -= bytes - stepBytes(kept);
    if (kept.length) next.set(rel, kept);
    else next.delete(rel);
  }
  return next;
}

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/** Whole-file patch minimized by core minimize (patch.ts:16), widened so no surrogate pair is split. */
function minimalPatch(rel: string, before: string, after: string): Patch | undefined {
  const [p] = makeEdit({ [rel]: before }, [{ file: rel, range: [0, before.length], newText: after }]).patches;
  if (!p) return undefined;
  const start = p.range[0] - (isHigh(before.charCodeAt(p.range[0] - 1)) ? 1 : 0);
  const end = p.range[1] + (isLow(before.charCodeAt(p.range[1])) ? 1 : 0);
  return { file: rel, range: [start, end], newText: after.slice(start, after.length - (before.length - end)) };
}

/**
 * Returns `log` with one step per file the turn changed (both before and after present). A step
 * whose `from` is not the last logged `to` means someone else wrote the file in between: the
 * chain is broken, so the older steps (which can never chain to the file again) are dropped.
 * A file the turn deleted or excluded (mixed, external, too large) loses its chain outright.
 */
export function logTurn(log: WriteLog, record: TurnRecord): WriteLog {
  const next = new Map(log);
  for (const { rel } of record.excluded) next.delete(rel);
  for (const { rel, before, after } of record.files) {
    if (after === null) next.delete(rel);
    if (before === null || after === null || before === after) continue;
    const patch = minimalPatch(rel, before, after);
    if (!patch) continue;
    const step: LogStep = { from: textDigest(before), to: textDigest(after), patch };
    const prev = next.get(rel) ?? [];
    const chained = prev.at(-1)?.to === step.from ? prev : [];
    next.delete(rel); // re-inserted last, so map order runs from least to most recently written
    next.set(rel, capSteps([...chained, step]));
  }
  return capTotal(next);
}
