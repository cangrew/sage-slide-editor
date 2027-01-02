import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';
import { describe, expect, it } from 'vitest';
import { CALLS_PER_INVOCATION, CUE_OPTIONS, EFFECT_FAMILIES, type CueOptValue } from '../src/cues.ts';
import { TIME_ARGS, walk, type N } from '../src/motionast.ts';

const TALK_JS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../engine/src/talk.js');

/** The engine's class methods by name, parsed from talk.js. */
function engineMethods(): Map<string, N> {
  const ast = parse(fs.readFileSync(TALK_JS, 'utf8'), { ecmaVersion: 'latest', sourceType: 'script' }) as N;
  const out = new Map<string, N>();
  walk(ast, (n) => {
    if (n.type === 'MethodDefinition' && n.key.type === 'Identifier') out.set(n.key.name, n.value);
  });
  return out;
}

const literal = (n: N): CueOptValue => (n.type === 'Literal' ? n.value : n.type === 'UnaryExpression' && n.operator === '-' ? -n.argument.value : null);

/** Positional slot names and defaults, the options-object slot and its destructured defaults. */
function signature(fn: N) {
  const args: string[] = [];
  const argDefaults: Record<string, CueOptValue> = {};
  let opts: number | undefined;
  let defaults: Record<string, CueOptValue> = {};
  fn.params.forEach((p: N, i: number) => {
    const target = p.type === 'AssignmentPattern' ? p.left : p;
    if (target.type !== 'ObjectPattern') {
      args.push(target.name);
      if (p.type === 'AssignmentPattern') argDefaults[target.name] = literal(p.right);
      return;
    }
    opts = i;
    args.push('opts');
    defaults = Object.fromEntries(target.properties.map((prop: N) => [prop.key.name, literal(prop.value.right)]));
  });
  return {
    args,
    ...(Object.keys(argDefaults).length ? { argDefaults } : {}),
    ...(opts === undefined ? {} : { opts }),
    defaults,
  };
}

describe('CUE_OPTIONS', () => {
  const engine = engineMethods();

  it('matches the engine signatures of in, out, words, anim and type', () => {
    for (const m of ['in', 'out', 'words', 'anim', 'type']) {
      expect(engine.has(m), m).toBe(true);
      expect(CUE_OPTIONS[m], m).toEqual(signature(engine.get(m)!));
    }
  });

  it('matches the engine for every method it lists', () => {
    for (const [m, spec] of Object.entries(CUE_OPTIONS)) {
      const sig = signature(engine.get(m)!);
      expect(spec, m).toEqual(sig);
      expect(Object.keys(spec.defaults), m).toEqual(Object.keys(sig.defaults));
    }
  });

  it('agrees with TIME_ARGS wherever TIME_ARGS names an options slot', () => {
    for (const [m, t] of Object.entries(TIME_ARGS)) if (t.opts !== undefined) expect(CUE_OPTIONS[m]?.opts, m).toBe(t.opts);
  });

  it('records the documented in defaults and a non-literal default as null', () => {
    expect(CUE_OPTIONS.in!.defaults).toEqual({ dur: 1, y: 40, x: 0, scale: 1, blur: 12, stagger: 0, ease: 'out', op: 1 });
    expect(CUE_OPTIONS.count!.defaults.format).toBeNull();
    expect(CUE_OPTIONS.hide!.opts).toBeUndefined();
  });

  it('records the target opacity op of in and show, with show taking an options slot', () => {
    expect(CUE_OPTIONS.show).toEqual({ args: ['sel', 't', 'opts'], opts: 2, defaults: { op: 1 } });
    expect(signature(engine.get('show')!)).toEqual(CUE_OPTIONS.show);
    expect(signature(engine.get('in')!).defaults.op).toBe(1);
  });

  it('records positional slot defaults such as the ease of tween and draw', () => {
    expect(CUE_OPTIONS.tween!.argDefaults).toEqual({ ease: 'out' });
    expect(CUE_OPTIONS.draw!.argDefaults).toEqual({ ease: 'inOut' });
    expect(signature(engine.get('draw')!).argDefaults).toEqual({ ease: 'inOut' });
    expect(CUE_OPTIONS.in!.argDefaults).toBeUndefined();
  });
});

describe('EFFECT_FAMILIES and CALLS_PER_INVOCATION', () => {
  it('groups swappable effects and counts words as two recorded calls', () => {
    expect(EFFECT_FAMILIES.map((f) => [...f])).toEqual([['in', 'out', 'words'], ['show', 'hide']]);
    for (const f of EFFECT_FAMILIES) for (const m of f) expect(CUE_OPTIONS[m], m).toBeDefined();
    expect(CALLS_PER_INVOCATION).toEqual({ words: 2 });
  });
});
