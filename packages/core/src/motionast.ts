// motionast.ts: an acorn view of the motion call sites in one beat function.
//
// A site is a direct `B.<method>(...)` call for a TIME_ARGS method, a `B.T.<method>(...)` call
// (absolute times), or a helper call that receives B (`W.px(B, ...)`, `D.press(B, ...)` where
// `D = B.lib.device`). Other calls on B (`B.els()`) are not sites. Each site records whether it
// runs in a loop or under a condition, whether it sits in the beat's expression body, and its
// nearest enclosing statement. Shared by stretchBeat and the cue model.
import type { Node } from 'acorn';

/** Arg indices holding times/durations, and the options-object index, per B method. */
export const TIME_ARGS: Record<string, { times: number[]; opts?: number }> = {
  in: { times: [1], opts: 2 }, out: { times: [1], opts: 2 }, words: { times: [1], opts: 2 },
  show: { times: [1] }, hide: { times: [1] }, set: { times: [1] },
  anim: { times: [1, 2], opts: 4 }, count: { times: [1, 2] }, type: { times: [1, 2] }, draw: { times: [1, 2] },
  tween: { times: [0, 1] },
};

export type N = Node & Record<string, any>;
export type SiteKind = 'direct' | 'absolute' | 'helper';
export interface MotionSite {
  kind: SiteKind;
  /** The B method (`in`, `anim`, ...) for direct and absolute sites; null for helpers. */
  method: string | null;
  call: N;
  inLoop: boolean;
  inConditional: boolean;
  /** The site lies in the beat function's expression body (`(B) => helper(B, 1)`). */
  exprBody: boolean;
  /** The nearest enclosing statement; null in an expression body. */
  stmt: N | null;
}
interface Ctx { inLoop: boolean; inConditional: boolean; exprBody: boolean; stmt: N | null }

const isNode = (v: unknown): v is N => !!v && typeof v === 'object' && typeof (v as N).type === 'string';
export function walk(n: N, visit: (n: N) => void) {
  visit(n);
  for (const k of Object.keys(n)) {
    if (k === 'loc') continue;
    const v = n[k];
    if (Array.isArray(v)) v.forEach((x) => isNode(x) && walk(x, visit));
    else if (isNode(v)) walk(v, visit);
  }
}

/** A numeric literal (optionally negated): its value and range; else null. */
export function numLit(n: N | undefined): { value: number; start: number; end: number } | null {
  if (!n) return null;
  if (n.type === 'Literal' && typeof n.value === 'number') return { value: n.value, start: n.start, end: n.end };
  if (n.type === 'UnaryExpression' && n.operator === '-' && n.argument.type === 'Literal' && typeof n.argument.value === 'number') return { value: -n.argument.value, start: n.start, end: n.end };
  return null;
}
export const fmtNum = (v: number) => String(+v.toFixed(6));

/** The beat function's B parameter name, or null when it is not a plain identifier. */
export const beatParam = (fn: N): string | null =>
  fn.params?.[0]?.type === 'Identifier' ? (fn.params[0].name as string) : null;

const LOOPS = new Set(['ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement']);
const LOOP_METHODS = new Set([
  'forEach', 'map', 'flatMap', 'filter', 'reduce', 'reduceRight', 'some', 'every',
  'find', 'findIndex', 'findLast', 'findLastIndex', 'sort',
]);
const BRANCH_KEYS: Record<string, string[]> = {
  IfStatement: ['consequent', 'alternate'], ConditionalExpression: ['consequent', 'alternate'], LogicalExpression: ['right'],
  SwitchCase: ['consequent'], TryStatement: ['handler'],
};
const isFn = (n: N) => n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression';
const isStmt = (n: N) => n.type !== 'BlockStatement' && /(Statement|Declaration)$/.test(n.type);

/** The property name of `o.p` or `o['p']`; null for any other computed key. */
const memberName = (m: N): string | null =>
  !m.computed ? m.property.name : m.property.type === 'Literal' && typeof m.property.value === 'string' ? m.property.value : null;
const isArrayFrom = (n: N) => n.callee.type === 'MemberExpression' && n.callee.object.type === 'Identifier'
  && n.callee.object.name === 'Array' && memberName(n.callee) === 'from';

function classify(n: N, bName: string): Pick<MotionSite, 'kind' | 'method'> | null {
  const c = n.callee as N;
  const isB = (o: N) => o.type === 'Identifier' && o.name === bName;
  if (c.type === 'MemberExpression' && c.object.type === 'MemberExpression' && isB(c.object.object) && c.object.property.name === 'T')
    return { kind: 'absolute', method: c.property.name ?? null };
  const method = c.type === 'MemberExpression' && isB(c.object) ? memberName(c) : null;
  if (method && Object.hasOwn(TIME_ARGS, method)) return { kind: 'direct', method };
  return (n.arguments as N[]).some(isB) ? { kind: 'helper', method: null } : null;
}

function childCtx(n: N, key: string, child: N, ctx: Ctx): Ctx {
  const loopCb = n.type === 'CallExpression' && key === 'arguments' && isFn(child) && n.callee.type === 'MemberExpression'
    && (LOOP_METHODS.has(memberName(n.callee) ?? '') || (isArrayFrom(n) && n.arguments[1] === child));
  return {
    ...ctx,
    inLoop: ctx.inLoop || LOOPS.has(n.type) || loopCb,
    inConditional: ctx.inConditional || !!BRANCH_KEYS[n.type]?.includes(key),
  };
}

/** Every motion site in the beat function `fn`, in source (preorder) order. */
export function callSites(fn: N, bName: string): MotionSite[] {
  const out: MotionSite[] = [];
  const visit = (n: N, ctx: Ctx) => {
    const here = isStmt(n) ? { ...ctx, stmt: n } : ctx;
    if (n.type === 'CallExpression') {
      const k = classify(n, bName);
      if (k) out.push({ ...k, call: n, ...here });
    }
    for (const key of Object.keys(n)) {
      if (key === 'loc') continue;
      const v = n[key];
      for (const x of Array.isArray(v) ? v : [v]) if (isNode(x)) visit(x, childCtx(n, key, x, here));
    }
  };
  const body = fn.body as N;
  visit(body, { inLoop: false, inConditional: false, exprBody: body.type !== 'BlockStatement', stmt: null });
  return out;
}
