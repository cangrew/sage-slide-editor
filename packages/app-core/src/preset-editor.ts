// The preset editor's pure draft model: an immutable sage-preset/1 doc plus a key unique to the draft.
// Every operation returns a new draft. The sidecar validates fully; these refuse only impossible edits.
import type { Preset } from './preset-protocol.ts';

type Call = Preset['calls'][number];
type Param = Preset['params'][string];
type Meta = Pick<Preset, 'name' | 'category' | 'dur'> & { description: string | undefined };

/** A copy of @sage/core's KEYFRAME_PROPS (app-core does not depend on core); a test keeps them equal. */
export const KEYFRAME_WHITELIST = [
  'offset', 'opacity', 'translate', 'rotate', 'scale', 'filter', 'clipPath', 'draw', 'type',
] as const;
export type KeyframeProp = (typeof KEYFRAME_WHITELIST)[number];
/** One keyframe, typed by the whitelist (the wire type only names offset). */
export type Keyframe = { [P in KeyframeProp]?: (P extends 'offset' ? number : number | string) | undefined };
export const isKeyframeProp = (p: string): p is KeyframeProp => (KEYFRAME_WHITELIST as readonly string[]).includes(p);

/** The call addCall appends: a fade over the whole preset. */
export const NEW_CALL: Call = { fn: 'anim', at: 0, dur: 'dur', kf: [{ opacity: 0 }, { opacity: 1 }] as Keyframe[] };

export class PresetEditError extends Error { override name = 'PresetEditError'; }

export interface PresetDraft {
  /** Unique per draft in this process, so two editors on the same preset never collide. */
  readonly key: number;
  readonly doc: Preset;
}

let lastKey = 0;
export const openDraft = (doc: Preset): PresetDraft => ({ key: ++lastKey, doc: structuredClone(doc) });
export const toDoc = (draft: PresetDraft): Preset => structuredClone(draft.doc);

const withDoc = (draft: PresetDraft, doc: Preset): PresetDraft => ({ key: draft.key, doc });

/** Drops members set to undefined, so a cleared optional field leaves the document. */
function defined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

const META_KEYS = ['name', 'category', 'dur', 'description'] as const;

/** Name, category and dur can be replaced; description can also be cleared with undefined. Other members are ignored. */
export function setMeta(draft: PresetDraft, changes: Partial<Meta>): PresetDraft {
  const meta = Object.fromEntries(META_KEYS.filter((k) => Object.hasOwn(changes, k)).map((k) => [k, changes[k]]));
  return withDoc(draft, defined({ ...draft.doc, ...meta }) as Preset);
}

export function setParam(draft: PresetDraft, name: string, param: Param): PresetDraft {
  return withDoc(draft, { ...draft.doc, params: { ...draft.doc.params, [name]: structuredClone(param) } });
}

export function removeParam(draft: PresetDraft, name: string): PresetDraft {
  if (!Object.hasOwn(draft.doc.params, name)) throw new PresetEditError(`no param "${name}"`);
  const { [name]: _removed, ...params } = draft.doc.params;
  return withDoc(draft, { ...draft.doc, params });
}

function checkIndex(length: number, i: number, what: string): void {
  if (!Number.isInteger(i) || i < 0 || i >= length) throw new PresetEditError(`no ${what} ${i}`);
}

function checkKeyframe(kf: Keyframe): void {
  for (const p of Object.keys(kf)) {
    if (!isKeyframeProp(p)) throw new PresetEditError(`"${p}" is not an animatable property`);
  }
  if (kf.offset !== undefined && typeof kf.offset !== 'number') throw new PresetEditError('offset must be a number');
}

/** Copies a non-empty keyframe list entering the draft, refusing properties outside the whitelist. */
function checkedKeyframes(list: readonly Keyframe[]): Keyframe[] {
  if (list.length === 0) throw new PresetEditError('a call needs at least one keyframe');
  list.forEach(checkKeyframe);
  return list.map((kf) => defined({ ...kf }));
}

const withCalls = (draft: PresetDraft, calls: Call[]): PresetDraft => withDoc(draft, { ...draft.doc, calls });

export function addCall(draft: PresetDraft, call: Call = NEW_CALL): PresetDraft {
  return withCalls(draft, [...draft.doc.calls, { ...structuredClone(call), kf: checkedKeyframes(call.kf) }]);
}

type OptionalCallKey = { [K in keyof Call]-?: object extends Pick<Call, K> ? K : never }[keyof Call];
const REQUIRED_CALL_KEYS = ['fn', 'at', 'dur', 'kf'] as const satisfies readonly Exclude<keyof Call, OptionalCallKey>[];

/** Members to replace; undefined clears an optional one. Required members can only be replaced. */
export type CallChanges = Partial<Omit<Call, OptionalCallKey>> & { [K in OptionalCallKey]?: Call[K] | undefined };

export function updateCall(draft: PresetDraft, i: number, changes: CallChanges): PresetDraft {
  checkIndex(draft.doc.calls.length, i, 'call');
  const cleared = REQUIRED_CALL_KEYS.find((k) => Object.hasOwn(changes, k) && changes[k] === undefined);
  if (cleared) throw new PresetEditError(`a call needs "${cleared}"`);
  const copy = { ...structuredClone(changes), ...(changes.kf && { kf: checkedKeyframes(changes.kf) }) };
  return withCalls(draft, draft.doc.calls.map((c, n) => (n === i ? defined({ ...c, ...copy }) as Call : c)));
}

export function moveCall(draft: PresetDraft, from: number, to: number): PresetDraft {
  [from, to].forEach((i) => checkIndex(draft.doc.calls.length, i, 'call'));
  const rest = draft.doc.calls.filter((_, n) => n !== from);
  return withCalls(draft, [...rest.slice(0, to), draft.doc.calls[from]!, ...rest.slice(to)]);
}

export function removeCall(draft: PresetDraft, i: number): PresetDraft {
  checkIndex(draft.doc.calls.length, i, 'call');
  if (draft.doc.calls.length === 1) throw new PresetEditError('a preset needs at least one call');
  return withCalls(draft, draft.doc.calls.filter((_, n) => n !== i));
}

function withKeyframes(draft: PresetDraft, c: number, edit: (kf: Keyframe[]) => Keyframe[]): PresetDraft {
  checkIndex(draft.doc.calls.length, c, 'call');
  return withCalls(draft, draft.doc.calls.map((call, n) => (n === c ? { ...call, kf: edit(call.kf) } : call)));
}

/** Inserts `kf` before keyframe `at` (at == length appends). */
export function addKeyframe(draft: PresetDraft, c: number, at: number, kf: Keyframe = {}): PresetDraft {
  return withKeyframes(draft, c, (list) => {
    if (!Number.isInteger(at) || at < 0 || at > list.length) throw new PresetEditError(`no keyframe slot ${at}`);
    return [...list.slice(0, at), ...checkedKeyframes([kf]), ...list.slice(at)];
  });
}

/** Sets one property of keyframe `k`; undefined clears it. Only whitelisted properties. */
export function setKeyframeValue(
  draft: PresetDraft, c: number, k: number, prop: string, value: number | string | undefined,
): PresetDraft {
  return withKeyframes(draft, c, (list) => {
    checkIndex(list.length, k, 'keyframe');
    return list.map((kf, n) => (n === k ? checkedKeyframes([{ ...kf, [prop]: value }])[0]! : kf));
  });
}

export function removeKeyframe(draft: PresetDraft, c: number, k: number): PresetDraft {
  return withKeyframes(draft, c, (list) => {
    checkIndex(list.length, k, 'keyframe');
    if (list.length === 1) throw new PresetEditError('a call needs at least one keyframe');
    return list.filter((_, n) => n !== k);
  });
}
