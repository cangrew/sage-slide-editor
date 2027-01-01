// cueedit.ts: literal-cue rewrites of direct B.* calls in a beat's motion source.
//
// locateCue finds a cue by its CueKey among the beat's staticCues, guarded by its text (cue-stale).
// setCue rewrites t, dur and the method within EFFECT_FAMILIES, writing only through literalSource.
// deleteCue removes a cue whose statement is exactly the call, or empties an expression body.
import { CUE_OPTIONS, EFFECT_FAMILIES, staticCues, type CueKey, type StaticCue } from './cues.ts';
import { assertLiteralCall, literalSource, methodAllowed } from './cuewrite.ts';
import { locate, type SpineSources } from './edit-spine.ts';
import type { SourceFile } from './load.ts';
import { beatParam, callSites, numLit, type MotionSite, type N } from './motionast.ts';
import { parseScript, registrations } from './motionsrc.ts';
import { applyPatches, EditError, makeEdit, type Edit, type Patch } from './patch.ts';

export interface LocatedCue { file: SourceFile; cue: StaticCue; call: N; bName: string; fn: N; site: MotionSite }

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
  const site = callSites(fn!, bName).find((s) => s.call.start === cue.start && s.call.end === cue.end);
  if (!site) throw new EditError('cue-not-found', `the ${key.method} cue in ${ref} has no call node`);
  return { file, cue, call: site.call, bName, fn: fn!, site };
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
  assertParses(text);
  return edit;
}

function assertParses(text: string) {
  try {
    parseScript(text);
  } catch (e) {
    throw new EditError('cue-broke-parse', `the patched motion file no longer parses: ${(e as Error).message}`);
  }
}

/** Locks deleteCue refuses; a computed row is still a plain statement that deletes cleanly. */
const DELETE_LOCKS = new Set(['loop', 'conditional', 'helper', 'absolute', 'unparsed']);

/** Remove one cue: its whole statement line, or an expression body that is exactly the call. */
export function deleteCue(src: SpineSources, ref: string, key: CueKey): Edit {
  const at = locateCue(src, ref, key), { file, cue } = at;
  if (cue.lock && DELETE_LOCKS.has(cue.lock)) throw new EditError('cue-locked', `this ${cue.key.method} cue cannot be deleted (${cue.lock})`);
  const patch = at.site.exprBody ? exprBodyPatch(at) : statementPatch(at);
  const edit = makeEdit({ [file.path]: file.text }, [patch]);
  assertParses(applyPatches(file.text, edit.patches, file.path));
  return edit;
}

const unchain = (n: N | null | undefined) => (n?.type === 'ChainExpression' ? n.expression : n);
const notStatement = (cue: StaticCue, why = 'is part of a larger expression') =>
  new EditError('cue-not-statement', `this ${cue.key.method} cue ${why}`);

/** `(B) => B.in(...)` becomes `(B) => {}`. */
function exprBodyPatch({ file, cue, call, fn }: LocatedCue): Patch {
  if (unchain(fn.body) !== call) throw notStatement(cue);
  const arrow = file.text.indexOf('=>', (fn.params as N[]).at(-1)?.end ?? fn.start);
  return { file: file.path, range: [arrow + 2, fn.end], newText: ' {}' };
}

const BLANK = /^[ \t]*\r?$/;
const TAIL = /^[ \t]*(\/\/[^\r\n]*)?(\r?\n|$)/;

/** The statement's whole line (same-line comment included) plus at most one neighbouring blank line. */
function statementPatch({ file, cue, call, fn, site }: LocatedCue): Patch {
  const stmt = site.stmt, body = fn.body.body as N[];
  if (!stmt || stmt.type !== 'ExpressionStatement' || unchain(stmt.expression) !== call || !body.includes(stmt)) throw notStatement(cue);
  const text = file.text;
  const start = text.lastIndexOf('\n', stmt.start - 1) + 1;
  const tail = TAIL.exec(text.slice(stmt.end));
  if (!BLANK.test(text.slice(start, stmt.start)) || !tail) throw notStatement(cue, 'shares its line with other code');
  if (joinsNeighbours(text, body, stmt)) throw notStatement(cue, 'cannot be removed without joining its neighbours');
  const end = stmt.end + tail[0].length;
  const prev = lineBefore(text, start), next = lineAt(text, end);
  const first = body[0] === stmt, last = body.at(-1) === stmt;
  if (next && BLANK.test(next.text) && (first || (prev && BLANK.test(prev.text)))) return { file: file.path, range: [start, next.end], newText: '' };
  if (prev && BLANK.test(prev.text) && last) return { file: file.path, range: [prev.start, end], newText: '' };
  return { file: file.path, range: [start, end], newText: '' };
}

/** Statements whose closing `}` always ends them, so no following line can continue them. */
const SELF_CLOSING = new Set(['FunctionDeclaration', 'ClassDeclaration', 'BlockStatement', 'TryStatement', 'SwitchStatement']);
/** A line starting with one of these continues an unterminated statement above it. */
const CONTINUES = /^[([`+\-/]/;

/** True when removing `stmt` would let ASI join its unterminated previous sibling to the next one. */
function joinsNeighbours(text: string, body: N[], stmt: N): boolean {
  const i = body.indexOf(stmt), prev = body[i - 1], next = body[i + 1];
  if (!prev || !next) return false;
  const closed = text.slice(prev.start, prev.end).trimEnd().endsWith(';') || SELF_CLOSING.has(prev.type);
  return !closed && CONTINUES.test(text.slice(next.start));
}

interface Line { text: string; start: number; end: number }
/** The line starting at `at` (end past its newline); null at the end of the text. */
function lineAt(text: string, at: number): Line | null {
  if (at >= text.length) return null;
  const nl = text.indexOf('\n', at), end = nl < 0 ? text.length : nl + 1;
  return { text: text.slice(at, nl < 0 ? end : nl), start: at, end };
}
/** The line ending just before `at`, a line start; null at the start of the text. */
function lineBefore(text: string, at: number): Line | null {
  if (at === 0) return null;
  const start = text.lastIndexOf('\n', at - 2) + 1;
  return { text: text.slice(start, at - 1), start, end: at };
}
