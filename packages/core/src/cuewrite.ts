// cuewrite.ts: the only way cue rewrites put values into beats/*.js.
//
// beats/*.js runs in the canvas page and in the published film (inlined in a <script> block),
// so a cue op may write nothing but a literal: a finite number, a boolean or an escaped
// string. Option keys and methods come from CUE_OPTIONS, and assertLiteralCall re-parses the
// patched call to check that every written argument is a literal or an object of literals.
import { parseExpressionAt } from 'acorn';
import { CUE_OPTIONS } from './cues.ts';
import type { N } from './motionast.ts';
import { EditError } from './patch.ts';

const IDENT = /^[A-Za-z_$][\w$]*$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const unsafe = (message: string) => new EditError('cue-unsafe-value', message);

/**
 * JS source for a cue value. Strings go through JSON.stringify with U+2028, U+2029 and '<'
 * escaped, so they cannot end a line, a string or the enclosing <script> block.
 */
export function literalSource(v: unknown): string {
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw unsafe(`${v} is not a finite number`);
    return String(v);
  }
  if (typeof v === 'string') {
    return JSON.stringify(v).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029').replace(/</g, '\\u003c');
  }
  throw unsafe(`a ${v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v} value cannot be written into a cue`);
}

/** Only the CUE_OPTIONS authoring methods may be written. */
export const methodAllowed = (m: string): boolean => Object.hasOwn(CUE_OPTIONS, m);

/** An identifier that is an options key of the method, never a prototype key. */
export function isSafeKey(method: string, key: string): boolean {
  const spec = methodAllowed(method) ? CUE_OPTIONS[method] : undefined;
  return !!spec && IDENT.test(key) && !FORBIDDEN_KEYS.has(key) && Object.hasOwn(spec.defaults, key);
}

// A raw '<', U+2028 or U+2029 is what literalSource escapes: refusing it keeps a string that
// bypassed the writer from ending the inlined <script> block or a line.
const RAW_UNSAFE = /[<\u2028\u2029]/;

const isScalar = (n: N): boolean =>
  (n.type === 'Literal' && !n.regex && n.bigint === undefined && !(typeof n.value === 'string' && RAW_UNSAFE.test(n.raw)))
  || (n.type === 'UnaryExpression' && n.operator === '-' && n.argument.type === 'Literal' && typeof n.argument.value === 'number');

const keyName = (p: N): string | null =>
  p.key.type === 'Identifier' ? p.key.name : p.key.type === 'Literal' && typeof p.key.value === 'string' ? p.key.value : null;

/** keyOk narrows the keys further: the options slot allows only the method's option keys. */
function isLiteralProp(p: N, keyOk: (k: string) => boolean): boolean {
  if (p.type !== 'Property' || p.computed || p.method || p.shorthand || p.kind !== 'init') return false;
  const k = keyName(p);
  return k !== null && !FORBIDDEN_KEYS.has(k) && keyOk(k) && isScalar(p.value);
}

const anyKey = (): boolean => true;

const isLiteralArg = (n: N, keyOk: (k: string) => boolean): boolean =>
  isScalar(n) || (n.type === 'ObjectExpression' && n.properties.every((p: N) => isLiteralProp(p, keyOk)));

export interface LiteralCallOptions {
  /** Argument indices the rewrite wrote; defaults to every argument. */
  written?: readonly number[];
  /** The beat's B parameter name. */
  bName?: string;
}

function parseCall(text: string, start: number): N {
  try {
    return parseExpressionAt(text, start, { ecmaVersion: 'latest' }) as N;
  } catch (e) {
    throw new EditError('cue-broke-parse', `the patched cue no longer parses: ${(e as Error).message}`);
  }
}

/** Re-parse the patched call at range and check it is `B.<method>(...)` with literal written arguments. */
export function assertLiteralCall(text: string, range: readonly [number, number], opts: LiteralCallOptions = {}): void {
  const [start, end] = range;
  // Parse only up to end, so a call followed by `, x` or `|| x` is not read as a larger expression.
  const parsed = parseCall(text.slice(0, end), start);
  const call = parsed.type === 'ChainExpression' ? parsed.expression as N : parsed;
  if (call.type !== 'CallExpression' || call.end !== end) throw unsafe('the patched range is not exactly one call');
  const c = call.callee as N;
  const isDirect = c.type === 'MemberExpression' && !c.computed && c.object.type === 'Identifier'
    && c.object.name === (opts.bName ?? 'B') && c.property.type === 'Identifier';
  if (!isDirect || !methodAllowed(c.property.name)) throw unsafe('the patched call is not a direct cue method call');
  const method: string = c.property.name;
  const args: readonly N[] = call.arguments;
  const written = opts.written ?? args.map((_, i) => i);
  for (const i of written) {
    const arg = Number.isInteger(i) ? args[i] : undefined;
    if (!arg) throw unsafe(`written index ${i} names no argument of the patched call`);
    const keyOk = i === CUE_OPTIONS[method]?.opts ? (k: string) => isSafeKey(method, k) : anyKey;
    if (!isLiteralArg(arg, keyOk)) throw unsafe(`argument ${i} of the patched call is not a literal`);
  }
}
