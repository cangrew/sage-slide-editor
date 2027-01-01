// The preset editor's pure draft model: an immutable sage-preset/1 document plus a key unique to
// this draft. Every operation returns a new draft; toDoc() is what presets.expand and the saves take.
// The sidecar validates fully; these operations only refuse edits that can never be valid.

import type { Preset } from './preset-protocol.ts';

type Call = Preset['calls'][number];
type Param = Preset['params'][string];
type Meta = Pick<Preset, 'name' | 'category' | 'dur'> & { description: string | undefined };
const META_KEYS = ['name', 'category', 'dur', 'description'] as const;
const NAME_MAX = 80;
const COPY_SUFFIX = ' copy';

/** A copy of @sage/core's KEYFRAME_PROPS (app-core does not depend on core); a test keeps them equal. */
export const KEYFRAME_WHITELIST = [
  'offset', 'opacity', 'translate', 'rotate', 'scale', 'filter', 'clipPath', 'draw', 'type',
] as const;
export type KeyframeProp = (typeof KEYFRAME_WHITELIST)[number];
/** One keyframe, typed by the whitelist (the wire type only names offset). */
export type Keyframe = { [P in KeyframeProp]?: (P extends 'offset' ? number : number | string) | undefined };
export const isKeyframeProp = (p: string): p is KeyframeProp => (KEYFRAME_WHITELIST as readonly string[]).includes(p);

/** The call addCall appends: a fade over the whole preset. */
const FADE: Keyframe[] = [{ opacity: 0 }, { opacity: 1 }];
export const NEW_CALL: Call = { fn: 'anim', at: 0, dur: 'dur', kf: FADE };

export class PresetEditError extends Error {
  override name = 'PresetEditError';
}

export interface PresetDraft {
  /** Unique per draft in this process, so two editors on the same preset never collide. */
  readonly key: number;
  readonly doc: Preset;
}

let lastKey = 0;

export function openDraft(doc: Preset): PresetDraft {
  lastKey += 1;
  return { key: lastKey, doc: structuredClone(doc) };
}

/** `<base>-copy`, then `<base>-copy-2`, ... : the first not in `taken`. */
export function uniquePresetId(base: string, taken: readonly string[]): string {
  const used = new Set(taken);
  const first = `${base}-copy`;
  if (!used.has(first)) return first;
  let n = 2;
  while (used.has(`${first}-${n}`)) n += 1;
  return `${first}-${n}`;
}

/** Duplicate & Edit: a draft of `doc` under an unused id. The copy is the person's, so no Claude stamp. */
export function duplicateDraft({ made: _made, ...doc }: Preset, taken: readonly string[]): PresetDraft {
  const name = `${doc.name.slice(0, NAME_MAX - COPY_SUFFIX.length)}${COPY_SUFFIX}`;
  return openDraft({ ...doc, id: uniquePresetId(doc.id, taken), name });
}

export function toDoc(draft: PresetDraft): Preset {
  return structuredClone(draft.doc);
}

const withDoc = (draft: PresetDraft, doc: Preset): PresetDraft => ({ key: draft.key, doc });

/** Drops members set to undefined, so a cleared optional field leaves the document. */
function defined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

// Meta

/** Only meta keys apply; name, category and dur can be replaced but not cleared. */
export function setMeta(draft: PresetDraft, changes: Partial<Meta>): PresetDraft {
  const picked = META_KEYS.filter((k) => Object.hasOwn(changes, k)).map((k) => [k, changes[k]] as const);
  const cleared = picked.find(([k, v]) => k !== 'description' && v === undefined);
  if (cleared) throw new PresetEditError(`a preset needs "${cleared[0]}"`);
  return withDoc(draft, defined({ ...draft.doc, ...Object.fromEntries(picked) }) as Preset);
}

// Params

export function setParam(draft: PresetDraft, name: string, param: Param): PresetDraft {
  return withDoc(draft, { ...draft.doc, params: { ...draft.doc.params, [name]: param } });
}

export function removeParam(draft: PresetDraft, name: string): PresetDraft {
  if (!Object.hasOwn(draft.doc.params, name)) throw new PresetEditError(`no param "${name}"`);
  const { [name]: _removed, ...params } = draft.doc.params;
  return withDoc(draft, { ...draft.doc, params });
}

// Calls

function checkIndex(length: number, i: number, what: string): void {
  if (!Number.isInteger(i) || i < 0 || i >= length) throw new PresetEditError(`no ${what} ${i}`);
}

const withCalls = (draft: PresetDraft, calls: Call[]): PresetDraft => withDoc(draft, { ...draft.doc, calls });

export function addCall(draft: PresetDraft, call: Call = NEW_CALL): PresetDraft {
  return withCalls(draft, [...draft.doc.calls, defined(structuredClone(call))]);
}

type RequiredCallKey = 'fn' | 'at' | 'dur' | 'kf';
const REQUIRED_CALL_KEYS: readonly RequiredCallKey[] = ['fn', 'at', 'dur', 'kf'];
/** Required members can be replaced but not cleared; undefined clears an optional one. */
export type CallChanges = Partial<Pick<Call, RequiredCallKey>> &
  { [K in Exclude<keyof Call, RequiredCallKey>]?: Call[K] | undefined };

export function updateCall(draft: PresetDraft, i: number, changes: CallChanges): PresetDraft {
  checkIndex(draft.doc.calls.length, i, 'call');
  const cleared = REQUIRED_CALL_KEYS.find((k) => Object.hasOwn(changes, k) && changes[k] === undefined);
  if (cleared) throw new PresetEditError(`a call needs "${cleared}"`);
  return withCalls(draft, draft.doc.calls.map((c, n) => (n === i ? defined({ ...c, ...changes }) as Call : c)));
}

export function moveCall(draft: PresetDraft, from: number, to: number): PresetDraft {
  checkIndex(draft.doc.calls.length, from, 'call');
  checkIndex(draft.doc.calls.length, to, 'call');
  const rest = draft.doc.calls.filter((_, n) => n !== from);
  return withCalls(draft, [...rest.slice(0, to), draft.doc.calls[from]!, ...rest.slice(to)]);
}

export function removeCall(draft: PresetDraft, i: number): PresetDraft {
  checkIndex(draft.doc.calls.length, i, 'call');
  if (draft.doc.calls.length === 1) throw new PresetEditError('a preset needs at least one call');
  return withCalls(draft, draft.doc.calls.filter((_, n) => n !== i));
}

// Keyframes

function withKeyframes(draft: PresetDraft, c: number, edit: (kf: Keyframe[]) => Keyframe[]): PresetDraft {
  checkIndex(draft.doc.calls.length, c, 'call');
  return withCalls(draft, draft.doc.calls.map((call, n) => (n === c ? { ...call, kf: edit(call.kf) } : call)));
}

/** Inserts `kf` before keyframe `at` (at == length appends). */
export function addKeyframe(draft: PresetDraft, c: number, at: number, kf: Keyframe = {}): PresetDraft {
  return withKeyframes(draft, c, (list) => {
    if (!Number.isInteger(at) || at < 0 || at > list.length) throw new PresetEditError(`no keyframe slot ${at}`);
    return [...list.slice(0, at), defined({ ...kf }), ...list.slice(at)];
  });
}

/** Sets one property of keyframe `k`; undefined clears it. Only whitelisted properties. */
export function setKeyframeValue(
  draft: PresetDraft, c: number, k: number, prop: string, value: number | string | undefined,
): PresetDraft {
  if (!isKeyframeProp(prop)) throw new PresetEditError(`"${prop}" is not an animatable property`);
  const isBadOffset = prop === 'offset' && value !== undefined && !(typeof value === 'number' && value >= 0 && value <= 1);
  if (isBadOffset) throw new PresetEditError('offset is a number in 0..1');
  return withKeyframes(draft, c, (list) => {
    checkIndex(list.length, k, 'keyframe');
    return list.map((kf, n) => (n === k ? defined({ ...kf, [prop]: value }) : kf));
  });
}

export function removeKeyframe(draft: PresetDraft, c: number, k: number): PresetDraft {
  return withKeyframes(draft, c, (list) => {
    checkIndex(list.length, k, 'keyframe');
    if (list.length === 1) throw new PresetEditError('a call needs at least one keyframe');
    return list.filter((_, n) => n !== k);
  });
}
