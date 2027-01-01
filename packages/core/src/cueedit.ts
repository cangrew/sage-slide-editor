// cueedit.ts: literal-cue rewrites of direct B.* calls in a beat's motion source.
//
// locateCue finds a cue by its CueKey among the beat's staticCues, guarded by its text (cue-stale).
// setCue rewrites t, dur and the method within EFFECT_FAMILIES, writing only through literalSource.
// insertCue appends a new direct call to the beat's registration, built only from literals,
// creating the registration in spine order when the beat has none.
import { CUE_OPTIONS, EFFECT_FAMILIES, staticCues, type CueKey, type CueOptValue, type StaticCue } from './cues.ts';
import { assertLiteralCall, isSafeKey, literalSource, methodAllowed } from './cuewrite.ts';
import { beatIdOf, locate, type SpineSources } from './edit-spine.ts';
import type { SourceFile } from './load.ts';
import { beatParam, callSites, numLit, walk, type N } from './motionast.ts';
import { insertionAfter, parseScript, quoteId, registrations } from './motionsrc.ts';
import { applyPatches, EditError, makeEdit, type Edit, type Patch } from './patch.ts';

export interface LocatedCue { file: SourceFile; cue: StaticCue; call: N; bName: string }

/** The cue a key names in beat `ref`; refuses cue-stale when its call text changed. */
export function locateCue(src: SpineSources, ref: string, key: CueKey): LocatedCue {
  const { file, reg, fn, bName } = beatOf(src, ref);
  const cue = reg && bName ? staticCues(file.text, reg).find((c) => sameKey(c.key, key)) : undefined;
  if (!cue || !bName) throw new EditError('cue-not-found', `no ${key.method} cue #${key.nth} for ${key.sel ?? 'no selector'} in ${ref}`);
  if (cue.key.text !== key.text) throw new EditError('cue-stale', `the ${key.method} cue in ${ref} changed since it was read`);
  // The exact call node: re-parsing from cue.start would read `B.in(...), x` as a sequence.
  const call = callSites(fn!, bName).find((s) => s.call.start === cue.start && s.call.end === cue.end)?.call;
  if (!call) throw new EditError('cue-not-found', `the ${key.method} cue in ${ref} has no call node`);
  return { file, cue, call, bName };
}

/** The beat's motion file, its registration, beat function and B parameter name (when present). */
function beatOf(src: SpineSources, ref: string) {
  const { chId } = locate(src, ref);
  const file = src.motion?.(chId);
  if (!file) throw new EditError('no-motion-file', `chapter "${chId}" has no motion file`);
  const reg = registrations(file.text).find((r) => r.id === ref);
  const fn = reg?.fn as N | null | undefined;
  return { file, reg, fn, bName: fn ? beatParam(fn) : null };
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

/** A cue insertCue writes: dur goes to its positional slot or the options object. */
export interface NewCue { method: string; sel: string | null; t: number; dur?: number; opts?: Record<string, CueOptValue> }

/** The positional slots insertCue can fill; methods needing keyframes, a function or a target are refused. */
const INSERT_ARGS = new Set(['sel', 't', 'dur', 'opts']);
const INDENT = '  ';

/** Append `B.<method>(...)` as the last statement of the beat's registration, adding one if missing. */
export function insertCue(src: SpineSources, ref: string, cue: NewCue): Edit {
  const { file, reg, fn, bName } = beatOf(src, ref);
  if (!reg) return insertRegistration(src, file, ref, cue);
  if (!fn || !bName) throw new EditError('cue-not-found', `${ref} has no beat function with a B parameter`);
  const callText = `${bName}.${callSource(cue)}`;
  return checkedInsert(file, appendPatch(file, fn, `${callText};`), callText, bName);
}

/** A new `Talk.beat` holding the one call, after the previous registered beat in spine order. */
function insertRegistration(src: SpineSources, file: SourceFile, ref: string, cue: NewCue): Edit {
  refuseUnresolved(file.text, ref);
  const callText = `B.${callSource(cue)}`, nl = eolOf(file.text);
  const block = `Talk.beat(${quoteId(ref, "'")}, (B) => {${nl}${INDENT}${callText};${nl}});${nl}`;
  const { at, newText } = registrationSlot(src, file.text, ref, block);
  return checkedInsert(file, { file: file.path, range: [at, at], newText }, callText, 'B', ref);
}

/** Refuse when a Talk.beat the static scan skips (computed id, or not top level) may register `ref`. */
function refuseUnresolved(text: string, ref: string) {
  const known = new Set(registrations(text).map((r) => r.start));
  walk(parseScript(text).ast as N, (n) => {
    const c = n.type === 'CallExpression' ? n.callee : null;
    if (c?.type !== 'MemberExpression' || c.object.name !== 'Talk' || (c.property.name ?? c.property.value) !== 'beat') return;
    if (known.has(n.start)) return;
    const a0 = (n.arguments as N[])[0];
    if (a0?.type === 'Literal' && a0.value !== ref) return;
    throw new EditError('cue-no-slot', `${ref} may be registered by a Talk.beat call the editor cannot read`);
  });
}

/** After the nearest earlier beat's registration, else before the nearest later one, else at the end. */
function registrationSlot(src: SpineSources, text: string, ref: string, block: string): { at: number; newText: string } {
  const { ch, index, chId } = locate(src, ref), regs = registrations(text), items = ch.beats.items;
  const regAt = (i: number) => regs.find((r) => r.id === `${chId}.${beatIdOf(items[i]!)}`), nl = eolOf(text);
  for (let i = index - 1; i >= 0; i--) {
    const r = regAt(i);
    if (r) return insertionAfter(text, r, block, nl);
  }
  for (let i = index + 1; i < items.length; i++) {
    const r = regAt(i);
    if (r) return { at: r.blockStart, newText: `${block}${nl}` };
  }
  return insertionAfter(text, undefined, block, nl);
}

/** Build the insert's edit and check the written call is literal and the file still parses. */
function checkedInsert(file: SourceFile, patch: Patch, callText: string, bName: string, created?: string): Edit {
  const edit = makeEdit({ [file.path]: file.text }, [patch]);
  const text = applyPatches(file.text, edit.patches, file.path);
  // The unminimized patch's offsets hold in the new text: nothing before its range moved.
  const start = patch.range[0] + patch.newText.lastIndexOf(callText);
  assertLiteralCall(text, [start, start + callText.length], { bName });
  try {
    parseScript(text);
  } catch (e) {
    throw new EditError('cue-broke-parse', `the patched motion file no longer parses: ${(e as Error).message}`);
  }
  if (created !== undefined) requireCreated(text, created, start);
  return edit;
}

/** The new registration must be the only one for `ref` and hold the written call as a real call node. */
function requireCreated(text: string, ref: string, start: number) {
  const regs = registrations(text).filter((r) => r.id === ref), fn = regs[0]?.fn as N | null | undefined;
  if (regs.length === 1 && fn && callSites(fn, 'B').some((s) => s.call.start === start)) return;
  throw new EditError('cue-no-slot', `the new registration of ${ref} would not run (it lands in a comment or string)`);
}

/** `<method>(<literal args>)`, options written in CUE_OPTIONS order. */
function callSource(cue: NewCue): string {
  const { method } = cue;
  const spec = typeof method === 'string' && methodAllowed(method) ? CUE_OPTIONS[method]! : undefined;
  if (!spec || spec.args.some((a) => !INSERT_ARGS.has(a))) throw new EditError('cue-bad-method', `insertCue cannot write a ${String(method)} cue`);
  const opts: Record<string, CueOptValue> = { ...cue.opts };
  if (cue.dur !== undefined && !spec.args.includes('dur')) {
    if (Object.hasOwn(opts, 'dur')) throw new EditError('cue-bad-key', 'dur is given twice');
    numberSource(cue.dur);
    opts.dur = cue.dur;
  }
  for (const k of Object.keys(opts)) {
    if (!isSafeKey(method, k)) throw new EditError('cue-bad-key', `${method} has no option "${k}"`);
    const d = spec.defaults[k];
    if (d !== null && typeof opts[k] !== typeof d) throw new EditError('cue-unsafe-value', `${method} option "${k}" must be a ${typeof d}`);
  }
  const optsText = Object.keys(spec.defaults).filter((k) => Object.hasOwn(opts, k)).map((k) => `${k}: ${literalSource(opts[k])}`);
  const args = spec.args.map((a) => {
    if (a === 'sel') return stringSource(cue.sel);
    if (a === 't') return numberSource(cue.t);
    if (a === 'dur') return numberSource(cue.dur);
    return optsText.length ? `{ ${optsText.join(', ')} }` : null;
  });
  return `${method}(${args.filter((a) => a !== null).join(', ')})`;
}

function stringSource(v: unknown): string {
  if (typeof v !== 'string') throw new EditError('cue-unsafe-value', `a selector must be a string, got ${typeof v}`);
  return literalSource(v);
}

const lineStart = (text: string, at: number) => text.lastIndexOf('\n', at - 1) + 1;
const indentAt = (text: string, at: number) => /^[ \t]*/.exec(text.slice(lineStart(text, at)))![0];

const eolOf = (text: string) => (text.includes('\r\n') ? '\r\n' : '\n');

/** The patch adding `stmt` after the body's last statement (before a final return or throw). */
function appendPatch(file: SourceFile, fn: N, stmt: string): Patch {
  const text = file.text, body = fn.body as N, nl = eolOf(text);
  if (body.type !== 'BlockStatement') return blockPatch(file, fn, stmt);
  const last = (body.body as N[]).at(-1);
  if (!last) return emptyBlockPatch(file, body, stmt);
  const ind = indentAt(text, last.start);
  if (last.type === 'ReturnStatement' || last.type === 'ThrowStatement') {
    const ls = lineStart(text, last.start);
    if (text.slice(ls, last.start).trim()) throw new EditError('cue-no-slot', 'the beat ends in a return that shares its line');
    return { file: file.path, range: [ls, ls], newText: `${ind}${stmt}${nl}` };
  }
  // After a same-line comment, so it stays with its statement; before a closing brace on that line.
  const lf = text.indexOf('\n', last.end), eol = lf < 0 ? text.length : lf - (text[lf - 1] === '\r' ? 1 : 0);
  const rest = text.slice(last.end, eol).trim();
  const at = !rest || rest.startsWith('//') ? eol : last.end;
  return { file: file.path, range: [at, at], newText: `${nl}${ind}${stmt}` };
}

/** An expression body becomes a block opened on the arrow's line, its parentheses dropped. */
function blockPatch(file: SourceFile, fn: N, stmt: string): Patch {
  const text = file.text, body = fn.body as N, nl = eolOf(text);
  const arrow = text.lastIndexOf('=>', body.start) + 2;
  // fn.end is past any closing parentheses acorn leaves out of the body's range.
  const bare = /^[\s(]*$/.test(text.slice(arrow, body.start)) && /^[\s)]*$/.test(text.slice(body.end, fn.end));
  const range: [number, number] = bare ? [arrow, fn.end] : [body.start, body.end];
  const base = indentAt(text, range[0]), inner = `${base}${INDENT}`;
  const block = `${bare ? ' ' : ''}{${nl}${inner}${text.slice(body.start, body.end)};${nl}${inner}${stmt}${nl}${base}}`;
  return { file: file.path, range, newText: block };
}

/** Insert at one point before the closing brace, so comments inside an empty block stay. */
function emptyBlockPatch(file: SourceFile, body: N, stmt: string): Patch {
  const text = file.text, base = indentAt(text, body.start), close = body.end - 1, nl = eolOf(text);
  const ls = Math.max(lineStart(text, close), body.start + 1);
  if (ls > body.start + 1 && !text.slice(ls, close).trim()) {
    return { file: file.path, range: [ls, ls], newText: `${base}${INDENT}${stmt}${nl}` };
  }
  // Only the blanks before the brace are replaced, so no trailing space is left behind.
  const from = body.start + 1 + text.slice(body.start + 1, close).trimEnd().length;
  return { file: file.path, range: [from, close], newText: `${nl}${base}${INDENT}${stmt}${nl}${base}` };
}
