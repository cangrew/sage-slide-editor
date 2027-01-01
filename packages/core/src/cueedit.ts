// cueedit.ts: literal-cue rewrites of direct B.* calls in a beat's motion source.
//
// locateCue finds a cue by its CueKey among the beat's staticCues, guarded by its text (cue-stale).
// setCue rewrites t, dur and the method within EFFECT_FAMILIES, writing only through literalSource.
import { CUE_OPTIONS, EFFECT_FAMILIES, staticCues, type CueKey, type StaticCue } from './cues.ts';
import { assertLiteralCall, literalSource, methodAllowed } from './cuewrite.ts';
import { locate, type SpineSources } from './edit-spine.ts';
import type { SourceFile } from './load.ts';
import { beatParam, callSites, numLit, type N } from './motionast.ts';
import { parseScript, registrations } from './motionsrc.ts';
import { applyPatches, EditError, makeEdit, type Edit, type Patch } from './patch.ts';

export interface LocatedCue { file: SourceFile; cue: StaticCue; call: N; bName: string }

/** The cue a key names in beat `ref`; refuses cue-stale when its call text changed. */
export function locateCue(src: SpineSources, ref: string, key: CueKey): LocatedCue {
  const { chId } = locate(src, ref);
  const file = src.motion?.(chId);
  if (!file) throw new EditError('no-motion-file', `chapter "${chId}" has no motion file`);
  const reg = registrations(file.text).find((r) => r.id === ref);
  const fn = reg?.fn as N | null | undefined;
  const bName = fn ? beatParam(fn) : null;
  const cue = reg && bName ? staticCues(file.text, reg).find((c) => sameKey(c.key, key)) : undefined;
  if (!cue || !bName) throw new EditError('cue-not-found', `no ${key.method} cue #${key.nth} for ${key.sel ?? 'no selector'} in ${ref}`);
  if (cue.key.text !== key.text) throw new EditError('cue-stale', `the ${key.method} cue in ${ref} changed since it was read`);
  // The exact call node: re-parsing from cue.start would read `B.in(...), x` as a sequence.
  const call = callSites(fn!, bName).find((s) => s.call.start === cue.start && s.call.end === cue.end)?.call;
  if (!call) throw new EditError('cue-not-found', `the ${key.method} cue in ${ref} has no call node`);
  return { file, cue, call, bName };
}

const sameKey = (a: CueKey, b: CueKey) => a.method === b.method && a.sel === b.sel && a.nth === b.nth;

/** The fields E3.1 rewrites; option keys come with setCue options. */
export interface CueSet { t?: number; dur?: number; method?: string }
const SET_FIELDS = new Set(['t', 'dur', 'method']);

/** Retime, change the duration of, or swap the method of one cue. */
export function setCue(src: SpineSources, ref: string, key: CueKey, set: CueSet): Edit {
  for (const f of Object.keys(set)) if (!SET_FIELDS.has(f)) throw new EditError('cue-bad-field', `setCue cannot set "${f}"`);
  const at = locateCue(src, ref, key);
  const patches: Patch[] = [], written: number[] = [];
  for (const f of ['t', 'dur'] as const) {
    if (set[f] === undefined) continue;
    const w = timePatch(at, f, set[f]);
    patches.push(w.patch);
    if (w.index !== null) written.push(w.index);
  }
  if (set.method !== undefined) patches.push(methodPatch(at, set.method));
  return checked(at, patches, written);
}

function requireEditable(cue: StaticCue, field: string) {
  if (cue.editable.includes(field)) return;
  throw new EditError('cue-locked', `${field} of this ${cue.key.method} cue is not editable${cue.lock ? ` (${cue.lock})` : ''}`);
}

/** A number written through literalSource; anything else is refused. */
function numberSource(v: unknown): string {
  if (typeof v !== 'number') throw new EditError('cue-unsafe-value', `a time must be a number, got ${typeof v}`);
  return literalSource(v);
}

/** The patch for t or dur: a positional argument, or dur's value in the options object. */
function timePatch({ file, cue, call }: LocatedCue, field: 't' | 'dur', v: number): { patch: Patch; index: number | null } {
  requireEditable(cue, field);
  const newText = numberSource(v);
  const spec = CUE_OPTIONS[cue.key.method]!, args = call.arguments as N[];
  const pos = spec.args.indexOf(field);
  const direct = pos >= 0 ? numLit(args[pos]) : null;
  if (direct) return { patch: { file: file.path, range: [direct.start, direct.end], newText }, index: pos };
  const opts = spec.opts !== undefined ? args[spec.opts] : undefined;
  const prop = opts?.type === 'ObjectExpression'
    ? (opts.properties as N[]).filter((p) => (p.key?.name ?? p.key?.value) === field).at(-1)
    : undefined;
  const lit = numLit(prop?.value);
  // Adding a missing dur key (editable lists it) is E3.2's option-key insertion.
  if (!lit) throw new EditError('cue-no-slot', `this ${cue.key.method} cue has no literal ${field} to rewrite`);
  // Other option values may be computed, so only the positional slot is re-checked as written.
  return { patch: { file: file.path, range: [lit.start, lit.end], newText }, index: null };
}

/** The patch swapping the callee's method within its family, when the arguments fit it. */
function methodPatch({ file, cue, call }: LocatedCue, method: string): Patch {
  requireEditable(cue, 'method');
  const from = cue.key.method;
  if (typeof method !== 'string' || !methodAllowed(method) || !EFFECT_FAMILIES.some((f) => f.includes(from) && f.includes(method))) {
    throw new EditError('cue-cross-family', `${from} cannot become ${String(method)}`);
  }
  const spec = CUE_OPTIONS[method]!, args = call.arguments as N[];
  const extraArgs = args.length > spec.args.length;
  const badKeys = optionKeys(call, from).filter((k) => k === null || !Object.hasOwn(spec.defaults, k));
  if (extraArgs || badKeys.length) throw new EditError('cue-bad-swap', `the arguments of this ${from} cue do not fit ${method}`);
  const prop = call.callee.property as N;
  return { file: file.path, range: [prop.start, prop.end], newText: method };
}

/** Every key the options object writes (computed values included); null for one with no static name. */
function optionKeys(call: N, method: string): (string | null)[] {
  const slot = CUE_OPTIONS[method]!.opts, o = slot !== undefined ? (call.arguments as N[])[slot] : undefined;
  if (o?.type !== 'ObjectExpression') return o ? [null] : [];
  return (o.properties as N[]).map((p) => (p.computed ? null : p.key?.name ?? p.key?.value ?? null));
}

/** Build the edit and re-parse the patched call and file (cue-broke-parse, cue-unsafe-value). */
function checked({ file, cue, bName }: LocatedCue, patches: Patch[], written: number[]): Edit {
  const edit = makeEdit({ [file.path]: file.text }, patches);
  const text = applyPatches(file.text, edit.patches, file.path);
  const end = cue.end + text.length - file.text.length;
  assertLiteralCall(text, [cue.start, end], { written, bName });
  try {
    parseScript(text);
  } catch (e) {
    throw new EditError('cue-broke-parse', `the patched motion file no longer parses: ${(e as Error).message}`);
  }
  return edit;
}
