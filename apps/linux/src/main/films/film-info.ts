// What the engine reports once a film has booted (FilmView.parseInfo), and the load-failure
// rules (FilmView.classify). Pure, so both are unit-tested.
import type { Hold } from '@sage/app-core/talk-folder';
import type { ChapterView } from '../../shared/state.ts';

export interface FilmInfo {
  holds: Hold[];
  chapters: ChapterView[];
  duration: number;
}

const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : []);

/** The `ready` message's holds (ids are 'chapter.beat'), chapters and duration. */
export function parseFilmInfo(msg: Record<string, unknown>): FilmInfo {
  const holds = list(msg['holds']).map((h, i): Hold => {
    const id = str(h['id']);
    const parts = id.split('.');
    const chapter = parts.length >= 2 && parts[0] ? parts[0] : undefined;
    const notes = str(h['notes']);
    return {
      index: i + 1, at: num(h['at']), label: str(h['label']), backup: h['backup'] === true,
      ...(chapter ? { chapter, beat: id } : {}),
      ...(notes ? { notes } : {}),
    };
  });
  const chapters = list(msg['chapters']).map((c): ChapterView => ({ id: str(c['id']), label: str(c['label']), at: num(c['at']), dark: c['dark'] === true }));
  return { holds, chapters, duration: num(msg['duration']) };
}

/** Holds from the engine (with notes), keeping the sidecar's chapter where the engine has none. */
export function mergeHolds(engine: readonly Hold[], sidecar: readonly Hold[]): Hold[] {
  const key = (t: number) => t.toFixed(3);
  const byTime = new Map(sidecar.map((h) => [key(h.at), h] as const));
  return engine.map((h) => {
    if (h.chapter !== undefined) return h;
    const chapter = byTime.get(key(h.at))?.chapter;
    return chapter === undefined ? h : { ...h, chapter };
  });
}

export type LoadFailure = 'superseded' | 'retry' | 'report';

// Chromium net error codes (net/base/net_error_list.h).
const ERR_ABORTED = -3;
const ERR_FILE_NOT_FOUND = -6;
const ERR_ACCESS_DENIED = -10;

/** A load interrupted by a newer one is not an error; a file a rebuild is still writing is retried. */
export function classifyLoadFailure(errorCode: number): LoadFailure {
  if (errorCode === ERR_ABORTED) return 'superseded';
  if (errorCode === ERR_FILE_NOT_FOUND || errorCode === ERR_ACCESS_DENIED) return 'retry';
  return 'report';
}

export const MAX_LOAD_RETRIES = 3;
export const LOAD_RETRY_STEP_MS = 250;

/** `(async (a, b) => { body })(argA, argB)`: callAsyncJavaScript's named arguments and await. */
export function asyncCallSource(body: string, args: Readonly<Record<string, unknown>> = {}): string {
  const names = Object.keys(args);
  for (const n of names) if (!/^[A-Za-z_$][\w$]*$/.test(n)) throw new Error(`bad argument name ${n}`);
  const values = names.map((n) => JSON.stringify(args[n] ?? null));
  return `(async (${names.join(', ')}) => {\n${body}\n})(${values.join(', ')})`;
}

/** A finite number for JavaScript source (NaN and Infinity become 0). */
export const jsNumber = (t: number): string => (Number.isFinite(t) ? String(t) : '0');
