// Converting a literal JS entrance or exit to a build step and back: the pure mapping, the blocker
// and the batch each conversion sends as one undo step.
import { describe, expect, it } from 'vitest';
import { buildToCueOp, conversionBlocker, cueToBuildOp, cueToStep, stepToCue, type CueRow } from '../src/cues-model.ts';

const row = (over: Partial<CueRow> & Pick<CueRow, 'key'>): CueRow => ({ start: 0, lock: null, t: 0, dur: null, opts: {}, ...over });
const EYE = row({
  key: { method: 'in', sel: '#c5-eye', nth: 0, text: "B.in('#c5-eye', 0.4, { dur: 0.8, y: 14 })" },
  start: 100, t: 0.4, dur: 0.8, opts: { dur: 0.8, y: 14 },
});
const earlier = row({ key: { method: 'out', sel: '#c5-eye, #a', nth: 0, text: "B.out('#c5-eye, #a', 0)" }, start: 50 });
const later = row({ key: { method: 'out', sel: '#a,#c5-eye', nth: 0, text: "B.out('#a,#c5-eye', 3)" }, start: 200, t: 3 });
const other = row({ key: { method: 'in', sel: '#tin', nth: 0, text: "B.in('#tin', 1)" }, start: 300, t: 1 });

describe('cueToStep', () => {
  it('maps an entrance to a beat-start effect step with its literal options', () => {
    expect(cueToStep(EYE)).toEqual({ sel: '#c5-eye', effect: 'in', t: 0.4, start: 'beat', dur: 0.8, y: 14 });
  });

  it('maps out, show and hide, and keeps ease and stagger', () => {
    const out = row({ key: { method: 'out', sel: '#a', nth: 0, text: '' }, t: 1, opts: { ease: 'inOut', stagger: 0.1, blur: 4 } });
    expect(cueToStep(out)).toEqual({ sel: '#a', effect: 'out', t: 1, start: 'beat', ease: 'inOut', stagger: 0.1, blur: 4 });
    expect(cueToStep(row({ key: { method: 'show', sel: '#a', nth: 0, text: '' }, t: 2 }))).toEqual({ sel: '#a', effect: 'show', t: 2, start: 'beat' });
    expect(cueToStep(row({ key: { method: 'hide', sel: '#a', nth: 0, text: '' }, t: 2 }))).toEqual({ sel: '#a', effect: 'hide', t: 2, start: 'beat' });
  });

  it('refuses a locked row, another method, no sel or t, and an option builds cannot express', () => {
    expect(cueToStep({ ...EYE, lock: 'loop' })).toBeNull();
    expect(cueToStep(row({ key: { method: 'words', sel: '#a', nth: 0, text: '' } }))).toBeNull();
    expect(cueToStep(row({ key: { method: 'in', sel: null, nth: 0, text: '' } }))).toBeNull();
    expect(cueToStep({ ...EYE, t: null })).toBeNull();
    expect(cueToStep({ ...EYE, opts: { op: 0.5 } })).toBeNull();
    expect(cueToStep({ ...EYE, opts: { y: null } })).toBeNull();
    for (const bad of [{ t: 75 }, { opts: { dur: 90 } }, { opts: { ease: 'power2' } }, { opts: { x: '10px' } }]) expect(cueToStep({ ...EYE, ...bad })).toBeNull();
    expect(cueToStep({ ...EYE, opts: { ease: 'cubic-bezier(0.2, 0, 0, 1)' } })).not.toBeNull();
    expect(cueToStep({ ...EYE, opts: { op: 1 } })).toEqual({ sel: '#c5-eye', effect: 'in', t: 0.4, start: 'beat' });
  });

  it('stepToCue is the reverse for an effect step at the beat, and refuses the rest', () => {
    expect(stepToCue(cueToStep(EYE)!)).toEqual({ method: 'in', sel: '#c5-eye', t: 0.4, dur: 0.8, opts: { y: 14 } });
    expect(stepToCue({ sel: '#a', effect: 'hide', t: 1 })).toEqual({ method: 'hide', sel: '#a', t: 1 });
    expect(stepToCue({ sel: '#a', preset: 'rise', t: 1 })).toBeNull();
    expect(stepToCue({ sel: '#a', effect: 'in', start: 'after', t: 1 })).toBeNull();
    expect(stepToCue({ sel: '#a', effect: 'in', t: 1, repeat: 2 })).toBeNull();
    expect(stepToCue({ sel: '#a', effect: 'in', t: 1, params: {} })).toBeNull();
    for (const bad of [{ ease: 'bogus' }, { t: 75 }, { x: '10px' }]) expect(stepToCue({ sel: '#a', effect: 'in', t: 1, ...bad })).toBeNull();
  });
});

describe('conversionBlocker', () => {
  it('passes when only earlier or other-target sites exist', () => {
    expect(conversionBlocker(EYE, [earlier, EYE, other], [])).toBeNull();
    const tween = row({ key: { method: 'tween', sel: null, nth: 0, text: 'B.tween(0, 1, f)' }, start: 400 });
    expect(conversionBlocker(EYE, [EYE, tween], [])).toBeNull();
  });

  it('reports a later site on the same target, even inside a selector list', () => {
    expect(conversionBlocker(EYE, [EYE, later], [])).toBe("a later out on #c5-eye in this beat would run before the build (B.out('#a,#c5-eye', 3))");
  });

  it('reports an existing build step and a later site not provably on another element', () => {
    expect(conversionBlocker(EYE, [EYE], [{ sel: '#c5-eye', effect: 'out', t: 3 }])).toBe('build step 0 on #c5-eye would start before the moved cue');
    for (const sel of [':is(#c5-eye, #x)', '.eye', '#c5 #c5-eye']) expect(conversionBlocker(EYE, [EYE, { ...later, key: { ...later.key, sel } }], [])).toMatch(/a later out/);
  });

  it('reports a later computed target and a first after step', () => {
    const computed = row({ key: { method: 'in', sel: null, nth: 0, text: 'B.in(sel, 2)' }, start: 400, lock: 'computed' });
    expect(conversionBlocker(EYE, [EYE, computed], [])).toBe('a later in with a computed target in this beat (B.in(sel, 2))');
    expect(conversionBlocker(EYE, [EYE], [{ sel: '#b', effect: 'in', start: 'after', t: 0 }])).toMatch(/starts after the beat script/);
  });

  it('reports a lock and a cue the mapping refuses', () => {
    expect(conversionBlocker({ ...EYE, lock: 'helper' }, [], [])).toBe('this cue is locked (helper)');
    expect(conversionBlocker({ ...EYE, opts: { op: 0.5 } }, [], [])).toBe('this in cue has options a build step cannot express');
  });
});

describe('conversion ops', () => {
  it('cueToBuildOp deletes the cue and appends its step in one batch', () => {
    const prior = { sel: '#b', effect: 'show', t: 0 };
    expect(cueToBuildOp('tools.rr', EYE, [EYE, other], [prior])).toEqual({ op: 'batch', args: { title: 'Move to Builds', ops: [
      { op: 'deleteCue', args: { ref: 'tools.rr', key: EYE.key } },
      { op: 'setBuilds', args: { ref: 'tools.rr', builds: [prior, cueToStep(EYE)] } },
    ] } });
  });

  it('cueToBuildOp throws the blocker reason', () => {
    expect(() => cueToBuildOp('tools.rr', EYE, [EYE, later], [])).toThrow(/later out on #c5-eye/);
  });

  it('buildToCueOp removes the step (null when it was the last) and inserts the cue', () => {
    const step = cueToStep(EYE)!, prior = { sel: '#b', effect: 'show', t: 0 };
    expect(buildToCueOp('tools.rr', [step], 0)).toEqual({ op: 'batch', args: { title: 'Move to Beat Script', ops: [
      { op: 'setBuilds', args: { ref: 'tools.rr', builds: null } },
      { op: 'insertCue', args: { ref: 'tools.rr', cue: { method: 'in', sel: '#c5-eye', t: 0.4, dur: 0.8, opts: { y: 14 } } } },
    ] } });
    const op = buildToCueOp('tools.rr', [prior, step], 1);
    expect(op.op === 'batch' && op.args.ops[0]).toEqual({ op: 'setBuilds', args: { ref: 'tools.rr', builds: [prior] } });
  });

  it('buildToCueOp throws for a missing or unconvertible step', () => {
    expect(() => buildToCueOp('tools.rr', [], 0)).toThrow(/no build step 0/);
    expect(() => buildToCueOp('tools.rr', [{ sel: '#a', preset: 'rise', t: 1 }], 0)).toThrow(/cannot be written as a beat script cue/);
  });

  it('buildToCueOp refuses when an earlier build step on the same target would flip order', () => {
    const out = { sel: '#a', effect: 'out', t: 3 }, back = { sel: '#a', effect: 'in', t: 0.4 };
    expect(() => buildToCueOp('tools.rr', [out, back], 1)).toThrow('build step 0 of tools.rr on #a would start after the moved cue');
    expect(() => buildToCueOp('tools.rr', [out, back], 0)).not.toThrow();
  });

  it('buildToCueOp refuses when a neighbour would re-anchor', () => {
    const a = { sel: '#a', effect: 'in', t: 0.4 }, after = { sel: '#b', effect: 'in', start: 'after', t: 0 };
    expect(() => buildToCueOp('tools.rr', [a, after], 0)).toThrow(/step 1 of tools.rr starts after this step/);
    expect(() => buildToCueOp('tools.rr', [a, { ...after, start: 'with' }], 0)).toThrow(/starts with/);
    expect(() => buildToCueOp('tools.rr', [after, a], 1)).toThrow(/starts after the beat script/);
  });
});
