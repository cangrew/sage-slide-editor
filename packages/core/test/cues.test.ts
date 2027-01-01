import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { staticCues, type StaticCue } from '../src/cues.ts';
import { registrations } from '../src/motionsrc.ts';

const cuesOf = (body: string, params = '(B)') => {
  const text = `Talk.beat('c.x', ${params} => ${body});`;
  return staticCues(text, registrations(text)[0]!);
};
const brief = (c: StaticCue) => [c.key.method, c.key.sel, c.key.nth, c.lock];

describe('staticCues lock reasons', () => {
  it('names loop, conditional, helper, absolute, computed and unparsed', () => {
    const cues = cuesOf(`{
  B.in('#ok', 0, { dur: 1 });
  W.MS.forEach((m, i) => B.in('#l', i));
  if (x) B.show('#c', 1);
  B.lib.tools.tool(B, 0, 1.2);
  B.T.in('#abs', 3);
  B.in('#cmp', p + 0.4);
  B.in('#u', 0, opts);
  B.set('#s', 0, { text: 'x' });
}`);
    expect(cues.map(brief)).toEqual([
      ['in', '#ok', 0, null],
      ['in', '#l', 0, 'loop'],
      ['show', '#c', 0, 'conditional'],
      ['B.lib.tools.tool', null, 0, 'helper'],
      ['T.in', '#abs', 0, 'absolute'],
      ['in', '#cmp', 0, 'computed'],
      ['in', '#u', 0, 'unparsed'],
      ['set', '#s', 0, 'unparsed'],
    ]);
    expect(cues.filter((c) => c.lock && c.lock !== 'computed').every((c) => c.editable.length === 0)).toBe(true);
  });

  it('treats a template selector with expressions and a spread option as locked', () => {
    const cues = cuesOf("{ B.in(`#m${i}`, 0); B.out('#a', 0, { ...o }); B.in('#r', ...r); }");
    expect(cues.map((c) => [c.key.sel, c.lock, c.editable])).toEqual([[null, 'computed', expect.anything()], ['#a', 'unparsed', []], ['#r', 'unparsed', []]]);
  });
});

describe('staticCues keys', () => {
  it('counts nth per method and selector in source order', () => {
    const cues = cuesOf("{ B.in('#a', 0); B.out('#a', 1); B.in('#b', 2); B.in('#a', 3); B.in(`#a`, 4); }");
    expect(cues.map((c) => [c.key.method, c.key.sel, c.key.nth])).toEqual([
      ['in', '#a', 0], ['out', '#a', 0], ['in', '#b', 0], ['in', '#a', 1], ['in', '#a', 2],
    ]);
    expect(cues[1]!.key.text).toBe("B.out('#a', 1)");
  });
});

describe('staticCues editable fields and literal opts', () => {
  it('keeps a literal dur editable beside a computed t', () => {
    const [c] = cuesOf("{ B.in('#a', p + 0.4, { dur: 0.8, y: k }); }");
    expect(c!.lock).toBe('computed');
    expect(c!.t).toBeNull();
    expect(c!.dur).toBe(0.8);
    expect(c!.editable).toContain('dur');
    expect(c!.editable).not.toContain('t');
    expect(c!.editable).not.toContain('y');
    expect(c!.opts).toEqual({ dur: 0.8 });
  });

  it('resolves a repeated option key last-wins', () => {
    const [a, b] = cuesOf("{ B.in('#a', 0, { dur: 1, dur: k }); B.in('#b', 0, { dur: k, dur: 1 }); }");
    expect([a!.lock, a!.dur, a!.opts]).toEqual(['computed', null, {}]);
    expect(a!.editable).not.toContain('dur');
    expect([b!.lock, b!.dur, b!.opts]).toEqual([null, 1, { dur: 1 }]);
    expect(b!.editable).toContain('dur');
  });

  it("locks count's format and keeps from editable", () => {
    const [c] = cuesOf("{ B.count('#n', 1, 2, 30, { from: 5, format: (v) => v }); }");
    expect(c!.lock).toBeNull();
    expect(c!.editable).toEqual(['t', 'dur', 'from']);
    expect(c!.opts).toEqual({ from: 5 });
  });

  it('gives show an options slot with op', () => {
    const [bare, faded] = cuesOf("{ B.show('#a', 1.5); B.show('#b', 2, { op: 0.5 }); }");
    expect(bare!.editable).toEqual(['t', 'method', 'op']);
    expect(bare!.opts).toEqual({});
    expect(bare!.dur).toBeNull();
    expect([faded!.lock, faded!.editable, faded!.opts]).toEqual([null, ['t', 'method', 'op'], { op: 0.5 }]);
  });

  it('gives hide no options slot', () => {
    const [c] = cuesOf("{ B.hide('#a', 1.5); }");
    expect(c!.editable).toEqual(['t', 'method']);
    expect(c!.opts).toEqual({});
    expect(c!.dur).toBeNull();
  });

  it('reads negative literals and a positional ease', () => {
    const [a, d] = cuesOf("{ B.out('#a', 0, { y: -30, ease: 'inOut' }); B.draw('#p', 0, 1, 0, 1, 'out'); }");
    expect(a!.opts).toEqual({ y: -30, ease: 'inOut' });
    expect(d!.editable).toEqual(['t', 'dur', 'ease']);
  });

  it('returns no cues without a simple B parameter', () => {
    expect(cuesOf("{ x.in('#a', 0); }", '({ x })')).toEqual([]);
  });
});

describe('staticCues on issta26 tools.rr', () => {
  const path = fileURLToPath(new URL('../../../fixtures/issta26/beats/tools.js', import.meta.url));
  const text = readFileSync(path, 'utf8');
  const reg = registrations(text).find((r) => r.id === 'tools.rr')!;
  const cues = staticCues(text, reg);

  it('lists every site once, in order', () => {
    expect(cues.map((c) => c.key.method)).toEqual(['out', 'anim', 'anim', 'anim', 'B.lib.device.rigShow', 'in', 'in', 'B.lib.tools.tool']);
  });

  it("makes B.in('#c5-eye') editable and the tool helper locked", () => {
    const eye = cues.find((c) => c.key.sel === '#c5-eye')!;
    expect(eye.key).toEqual({ method: 'in', sel: '#c5-eye', nth: 0, text: "B.in('#c5-eye', 0.4, { dur: 0.8, y: 14 })" });
    expect(eye.lock).toBeNull();
    expect([eye.t, eye.dur, eye.opts]).toEqual([0.4, 0.8, { dur: 0.8, y: 14 }]);
    expect(eye.editable).toEqual(['t', 'method', 'dur', 'y', 'x', 'scale', 'blur', 'stagger', 'ease', 'op']);
    expect(text.slice(eye.start, eye.end)).toBe(eye.key.text);
    const tool = cues.at(-1)!;
    expect([tool.lock, tool.editable]).toEqual(['helper', []]);
  });

  it('reads the anim positional dur', () => {
    const gl = cues.find((c) => c.key.sel === '#gl')!;
    expect([gl.t, gl.dur, gl.lock]).toEqual([0.2, 0.4, null]);
    expect(gl.editable).toEqual(['t', 'dur', 'ease', 'stagger']);
  });
});
