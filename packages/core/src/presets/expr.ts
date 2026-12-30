// Safe arithmetic for sage-preset/1 templates. A tokenizer and Pratt parser
// evaluate `+ - * / %`, unary minus, parentheses, params and enum.field
// lookups. Nothing here uses eval or Function, and every failure is a
// PresetError so callers can surface one diagnostic kind.

export class PresetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PresetError';
  }
}

export type ScopeValue = number | string | Readonly<Record<string, number>>;
export type Scope = Readonly<Record<string, ScopeValue>>;

const MAX_LENGTH = 256;
const MAX_DEPTH = 32;
const MAX_DECIMALS = 4;
// Past this magnitude String() switches to exponent notation, which the
// evaluator itself would not read back.
const MAX_MAGNITUDE = 1e21;
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const BINDING: Readonly<Record<string, number>> = { '+': 1, '-': 1, '*': 2, '/': 2, '%': 2 };

type Token = { kind: 'num'; value: number } | { kind: 'id' | 'op'; text: string };

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const TOKEN = /\s*(?:(\d+(?:\.\d+)?|\.\d+)|([A-Za-z_][A-Za-z0-9_]*)|([-+*/%().]))/y;

function tokenize(src: string): Token[] {
  if (src.length > MAX_LENGTH) throw new PresetError(`expression is longer than ${MAX_LENGTH} characters`);
  const tokens: Token[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < src.length) {
    if (/^\s*$/.test(src.slice(TOKEN.lastIndex))) break;
    const at = TOKEN.lastIndex;
    const m = TOKEN.exec(src);
    if (!m) throw new PresetError(`unexpected character at ${at} in "${src}"`);
    if (m[1] !== undefined) tokens.push({ kind: 'num', value: Number(m[1]) });
    else if (m[2] !== undefined) tokens.push({ kind: 'id', text: m[2] });
    else tokens.push({ kind: 'op', text: m[3]! });
  }
  return tokens;
}

function finite(v: number, what: string): number {
  if (!Number.isFinite(v)) throw new PresetError(`${what} is not a finite number`);
  return v;
}

function safeName(name: string): string {
  if (FORBIDDEN.has(name)) throw new PresetError(`identifier "${name}" is not allowed`);
  return name;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function lookup(scope: Scope, name: string, field: string | undefined): number {
  if (!Object.hasOwn(scope, safeName(name))) throw new PresetError(`unknown identifier "${name}"`);
  const value = scope[name];
  if (isRecord(value)) {
    if (field === undefined) throw new PresetError(`"${name}" needs a field, as in ${name}.x`);
    if (!Object.hasOwn(value, safeName(field))) throw new PresetError(`unknown field "${name}.${field}"`);
    return finite(value[field] as number, `${name}.${field}`);
  }
  if (field !== undefined) throw new PresetError(`"${name}" has no fields`);
  if (typeof value !== 'number') throw new PresetError(`"${name}" is not a number`);
  return finite(value, name);
}

function apply(op: string, a: number, b: number): number {
  if ((op === '/' || op === '%') && b === 0) throw new PresetError('division by zero');
  const v = op === '+' ? a + b : op === '-' ? a - b : op === '*' ? a * b : op === '/' ? a / b : a % b;
  return finite(v, `result of ${op}`);
}

class Parser {
  private pos = 0;
  private readonly tokens: readonly Token[];
  private readonly scope: Scope;

  constructor(tokens: readonly Token[], scope: Scope) {
    this.tokens = tokens;
    this.scope = scope;
  }

  run(): number {
    const v = this.expr(0, 1);
    if (this.pos < this.tokens.length) throw new PresetError('unexpected trailing input');
    return v;
  }

  private next(): Token {
    const t = this.tokens[this.pos++];
    if (!t) throw new PresetError('unexpected end of expression');
    return t;
  }

  private isOp(text: string): boolean {
    const t = this.tokens[this.pos];
    return t?.kind === 'op' && t.text === text;
  }

  private expr(minBinding: number, depth: number): number {
    if (depth > MAX_DEPTH) throw new PresetError(`expression is nested too deep (limit ${MAX_DEPTH})`);
    let left = this.prefix(depth);
    for (;;) {
      const t = this.tokens[this.pos];
      const binding = t?.kind === 'op' ? BINDING[t.text] : undefined;
      if (t?.kind !== 'op' || binding === undefined || binding <= minBinding) return left;
      this.pos++;
      // Only parentheses and unary minus deepen the nesting; a right operand
      // recurses at most once per precedence level, so it keeps the depth.
      left = apply(t.text, left, this.expr(binding, depth));
    }
  }

  private prefix(depth: number): number {
    const t = this.next();
    if (t.kind === 'num') return t.value;
    if (t.kind === 'id') return lookup(this.scope, t.text, this.field());
    if (t.text === '-') return finite(-this.expr(BINDING['*']!, depth + 1), 'negation');
    if (t.text !== '(') throw new PresetError(`unexpected "${t.text}"`);
    const v = this.expr(0, depth + 1);
    if (!this.isOp(')')) throw new PresetError('missing ")"');
    this.pos++;
    return v;
  }

  private field(): string | undefined {
    if (!this.isOp('.')) return undefined;
    this.pos++;
    const t = this.next();
    if (t.kind !== 'id') throw new PresetError('expected a field name after "."');
    return t.text;
  }
}

/** Evaluates a preset expression to a finite number or throws PresetError. */
export function evaluate(src: string, scope: Scope): number {
  if (typeof src !== 'string') throw new PresetError('expression must be a string');
  if (!isRecord(scope)) throw new PresetError('scope must be an object');
  return new Parser(tokenize(src), scope).run();
}

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
// Arguments allow only plain spaces as whitespace and need at least one digit.
const FUNC = /^(?:rgb|hsl)a?\((?=[^)]*\d)(?:[\d. ,/%+-]|deg|turn|rad|none)*\)$/;
const KEYWORD = /^[a-z]+$/;
const VAR = /^var\(--[a-z0-9]+(?:-[a-z0-9]+)*\)$/;

/** True for hex, rgb(), hsl(), a bare colour keyword or var(--slug). */
export function isCssColour(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  return [HEX, FUNC, KEYWORD, VAR].some((re) => re.test(value));
}

function format(v: number): string {
  if (Math.abs(v) >= MAX_MAGNITUDE) throw new PresetError(`result ${v} is too large to write as a plain decimal`);
  const rounded = Number(v.toFixed(MAX_DECIMALS));
  return String(rounded === 0 ? 0 : rounded);
}

function fill(src: string, scope: Scope): string {
  const name = src.trim();
  // Only a bare identifier may name a colour param, and it passes the same
  // allowlist as the numeric path.
  const isParam = IDENT.test(name) && Object.hasOwn(scope, safeName(name));
  const value = isParam ? scope[name] : undefined;
  if (typeof value !== 'string') return format(evaluate(src, scope));
  if (!isCssColour(value)) throw new PresetError(`param "${name}" is not a CSS colour`);
  return value;
}

/** Replaces each {expr} in a template; colour params must pass isCssColour. */
export function substitute(template: string, scope: Scope): string {
  if (typeof template !== 'string') throw new PresetError('template must be a string');
  if (!isRecord(scope)) throw new PresetError('scope must be an object');
  const parts = template.split(/(\{[^{}]*\})/);
  return parts.map((part) => {
    if (part.startsWith('{') && part.endsWith('}') && part.length > 1) {
      const inner = part.slice(1, -1);
      if (inner.trim() === '') throw new PresetError('empty placeholder "{}"');
      return fill(inner, scope);
    }
    if (/[{}]/.test(part)) throw new PresetError(`unbalanced brace in "${template}"`);
    return part;
  }).join('');
}
