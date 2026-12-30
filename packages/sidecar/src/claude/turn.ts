// turn.ts: records the before-text of every talk file Claude writes during one turn, so the
// turn can later be attributed and inverted. Inert until the session wires it (F4.3).

/** Per-file cap on before or after text, in bytes. */
export const FILE_CAP = 2 * 1024 * 1024;
/** Cap on all before and after text kept for one turn, in bytes. */
export const TURN_CAP = 16 * 1024 * 1024;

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

  /** Reads every captured file's after-text, classifies the files and resets the recorder. */
  finish(readAfter: ReadFile): TurnRecord {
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
    this.reset();
    return record;
  }

  private reset(): void {
    this.turn = null;
    this.entries = new Map();
    this.others = new Map();
    this.captured = 0;
  }
}
