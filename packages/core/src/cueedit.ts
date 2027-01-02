// cueedit.ts: literal-cue rewrites of direct B.* calls in a beat's motion source.
//
// locateCue finds a cue by its CueKey among the beat's staticCues, guarded by its text (cue-stale).
// setCue rewrites t, dur, the method within EFFECT_FAMILIES and option keys, writing only through literalSource.
// deleteCue removes a cue whose statement is exactly the call, or empties an expression body.
// insertCue appends a new direct call to the beat's registration, built only from literals,
// creating the registration in spine order when the beat has none.
import { parseExpressionAt } from 'acorn';
import { CUE_OPTIONS, EFFECT_FAMILIES, literal, staticCues, type CueKey, type CueOptValue, type CueOptionSpec, type StaticCue } from './cues.ts';
import { assertLiteralCall, isSafeKey, literalSource, methodAllowed } from './cuewrite.ts';
import { beatIdOf, locate, type SpineSources } from './edit-spine.ts';
import type { SourceFile } from './load.ts';
import { beatParam, callSites, numLit, walk, type MotionSite, type N } from './motionast.ts';
import { insertionAfter, parseScript, quoteId, registrations } from './motionsrc.ts';
import { applyPatches, EditError, makeEdit, type Edit, type Patch } from './patch.ts';

export interface LocatedCue { file: SourceFile; cue: StaticCue; call: N; bName: string; fn: N; site: MotionSite }

/** The cue a key names in beat `ref`; refuses cue-stale when its call text changed. */
export function locateCue(src: SpineSources, ref: string, key: CueKey): LocatedCue {
  const { file, reg, fn, bName } = beatOf(src, ref);
  const cue = reg && bName ? staticCues(file.text, reg).find((c) => sameKey(c.key, key)) : undefined;
  if (!cue || !bName) throw new EditError('cue-not-found', `no ${key.method} cue #${key.nth} for ${key.sel ?? 'no selector'} in ${ref}`);
  if (cue.key.text !== key.text) throw new EditError('cue-stale', `the ${key.method} cue in ${ref} changed since it was read`);
  // The exact call node: re-parsing from cue.start would read `B.in(...), x` as a sequence.
  const site = callSites(fn!, bName).find((s) => s.call.start === cue.start && s.call.end === cue.end);
  if (!site) throw new EditError('cue-not-found', `the ${key.method} cue in ${ref} has no call node`);
  return { file, cue, call: site.call, bName, fn: fn!, site };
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

/** Option values to write; null removes the key. */
export type CueOptSet = Readonly<Record<string, number | string | boolean | null>>;
export interface CueSet { t?: number; dur?: number; method?: string; opts?: CueOptSet }
const SET_FIELDS = new Set(['t', 'dur', 'method', 'opts']);

/** Retime, change the duration of, swap the method of, or set option keys of one cue. */
export function setCue(src: SpineSources, ref: string, key: CueKey, set: CueSet): Edit {
  for (const f of Object.keys(set)) if (!SET_FIELDS.has(f)) throw new EditError('cue-bad-field', `setCue cannot set "${f}"`);
  const at = locateCue(src, ref, key);
  const spec = CUE_OPTIONS[at.cue.key.method], patches: Patch[] = [], written: number[] = [];
  if (!spec) throw new EditError('cue-locked', `this ${at.cue.key.method} cue is not editable (${at.cue.lock})`);
  for (const f of ['t', 'dur'] as const) {
    if (set[f] === undefined || !spec.args.includes(f)) continue;
    patches.push(timePatch(at, f, set[f]));
    written.push(spec.args.indexOf(f));
  }
  if (set.method !== undefined) patches.push(methodPatch(at, set.method, set.opts));
  // Option keys are checked against the method the cue ends up with.
  const target = set.method ?? at.cue.key.method;
  const opts = optionSet(set, CUE_OPTIONS[target]!), op = opts && optsPatch(at, opts, target);
  // Other option values may be computed, so the options slot is not re-checked as written.
  if (op) patches.push(op);
  return checked(at, patches, written);
}

/** set.opts, with a dur that is not positional folded in as the dur option. */
function optionSet(set: CueSet, spec: CueOptionSpec): CueOptSet | undefined {
  if (set.dur === undefined || spec.args.includes('dur')) return set.opts;
  if (set.opts && Object.hasOwn(set.opts, 'dur')) throw new EditError('cue-bad-field', 'set dur or opts.dur, not both');
  numberSource(set.dur);
  return { ...set.opts, dur: set.dur };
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

/** The patch for a positional t or dur. */
function timePatch({ file, cue, call }: LocatedCue, field: 't' | 'dur', v: number): Patch {
  requireEditable(cue, field);
  const newText = numberSource(v);
  const direct = numLit((call.arguments as N[])[CUE_OPTIONS[cue.key.method]!.args.indexOf(field)]);
  if (!direct) throw new EditError('cue-no-slot', `this ${cue.key.method} cue has no literal ${field} to rewrite`);
  return { file: file.path, range: [direct.start, direct.end], newText };
}

/** A value of the key's default type, written through literalSource. */
function optSource(spec: CueOptionSpec, k: string, v: unknown): string {
  if (typeof v !== typeof spec.defaults[k]) throw new EditError('cue-unsafe-value', `${k} must be a ${typeof spec.defaults[k]}`);
  return literalSource(v);
}

/** The patch writing option keys of `method` (the cue's, or the one it swaps to): into the options object, or a new options argument. */
function optsPatch({ file, cue, call }: LocatedCue, opts: CueOptSet, method: string): Patch | null {
  const spec = CUE_OPTIONS[method]!, args = call.arguments as N[], from = CUE_OPTIONS[cue.key.method]!;
  const o = spec.opts !== undefined ? args[spec.opts] : undefined;
  if (spec.opts === undefined || args.length < spec.opts || (o && o.type !== 'ObjectExpression')) {
    throw new EditError('cue-no-options-slot', `this ${method} cue has no options object to write`);
  }
  if (o?.properties.some((p: N) => p.type !== 'Property')) throw new EditError('cue-spread', `the options of this ${method} cue spread other keys`);
  const entries = Object.entries(opts).map(([k, v]) => {
    // A swap may remove a key only the old method has.
    const known = isSafeKey(method, k) || (v === null && isSafeKey(cue.key.method, k));
    if (!known) throw new EditError('cue-bad-field', `"${k}" is not an option of ${method}`);
    // A key only the swapped-to method has is as editable as the swap itself.
    requireEditable(cue, Object.hasOwn(from.defaults, k) ? k : 'method');
    if (o) requirePlainLiteral(o, k);
    return [k, v === null ? null : optSource(spec, k, v)] as const;
  });
  if (o) {
    const newText = entries.reduce((s, [k, v]) => (v === null ? removeKey(s, k) : putKey(s, k, v)), file.text.slice(o.start, o.end));
    return { file: file.path, range: [o.start, o.end], newText };
  }
  const added = entries.filter(([, v]) => v !== null);
  if (!added.length) return null;
  const end = args.at(-1)!.end as number;
  return { file: file.path, range: [end, end], newText: `, { ${added.map(([k, v]) => `${k}: ${v}`).join(', ')} }` };
}

/** Refuses cue-locked unless every occurrence of k in the object is a plain `k: literal`. */
function requirePlainLiteral(o: N, k: string) {
  const plain = (p: N) => p.kind === 'init' && !p.method && !p.shorthand && !p.computed && literal(p.value) !== undefined;
  if ((o.properties as N[]).every((p) => propName(p) !== k || plain(p))) return;
  throw new EditError('cue-locked', `option ${k} of this cue is not a plain literal`);
}

// Object text edits: s is the source of one object literal of plain properties.
const propsOf = (s: string): N[] => (parseExpressionAt(s, 0, { ecmaVersion: 'latest' }) as N).properties;
const propName = (p: N): string | undefined => p.key.name ?? p.key.value;
const splice = (s: string, a: number, b: number, t: string) => s.slice(0, a) + t + s.slice(b);

/** Replace the last occurrence of k, or append it after the last property in the object's style. */
function putKey(s: string, k: string, v: string): string {
  const ps = propsOf(s), hit = ps.filter((p) => propName(p) === k).at(-1);
  if (hit) return splice(s, hit.value.start, hit.value.end, v);
  const last = ps.at(-1);
  if (!last) return `{ ${k}: ${v} }`;
  const gap = ps.length > 1 ? s.slice(ps.at(-2)!.end, last.start) : `,${s.slice(1, last.start)}`;
  return splice(s, last.end, last.end, `${/^\s*,\s*$/.test(gap) ? gap : ', '}${k}: ${v}`);
}

/** Remove every occurrence of k with its separator; removing the last key leaves {}. */
function removeKey(s: string, k: string): string {
  const ps = propsOf(s), i = ps.findIndex((p) => propName(p) === k);
  if (i < 0) return s;
  if (ps.length === 1) return '{}';
  const next = i < ps.length - 1 ? splice(s, ps[i]!.start, ps[i + 1]!.start, '') : splice(s, ps[i - 1]!.end, ps[i]!.end, '');
  return removeKey(next, k);
}

/** The patch swapping the callee's method within its family, when the arguments fit it. */
function methodPatch({ file, cue, call }: LocatedCue, method: string, opts: CueOptSet | undefined): Patch {
  requireEditable(cue, 'method');
  const from = cue.key.method;
  if (typeof method !== 'string' || !methodAllowed(method) || !EFFECT_FAMILIES.some((f) => f.includes(from) && f.includes(method))) {
    throw new EditError('cue-cross-family', `${from} cannot become ${String(method)}`);
  }
  const spec = CUE_OPTIONS[method]!, args = call.arguments as N[];
  const extraArgs = args.length > spec.args.length;
  const removed = (k: string) => !!opts && Object.hasOwn(opts, k) && opts[k] === null;
  const badKeys = optionKeys(call, from).filter((k) => k === null || (!Object.hasOwn(spec.defaults, k) && !removed(k)));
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
