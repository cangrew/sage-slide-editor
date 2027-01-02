import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { staticCues, talkCues, type StaticCue } from '../src/cues.ts';
import { loadTalk } from '../src/load.ts';
import { registrations } from '../src/motionsrc.ts';
import { recordTalk } from '../src/record.ts';
import { ISSTA, mini, oneChapter, spineOf } from './helpers.ts';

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

describe('talkCues on issta26', () => {
  const talk = loadTalk(ISSTA);
  const rec = recordTalk(talk);
  const rows = talkCues(talk, rec);

  it('joins every recorded JS call to exactly one site', () => {
    const jsCalls = [...rec.beats.values()].flatMap((b) => b.calls).filter((c) => !c.origin);
    expect(jsCalls.length).toBeGreaterThan(0);
    expect(rows.filter((r) => r.origin === 'js').reduce((n, r) => n + r.calls, 0)).toBe(jsCalls.length);
  });

  it("makes tools.rr's B.in('#c5-eye') editable and the tool helper locked", () => {
    const rr = talkCues(talk, rec, { ref: 'tools.rr' });
    expect(rr.every((r) => r.beat === 'tools.rr')).toBe(true);
    const eye = rr.find((r) => r.sel === '#c5-eye')!;
    expect(eye).toMatchObject({ origin: 'js', method: 'in', count: 1, calls: 1, start: 0.4, end: 1.2, targets: ['#c5-eye'], lock: null, opacity: true, file: 'beats/tools.js' });
    expect(eye.editable).toContain('dur');
    expect(eye.beatLoc).toMatchObject({ file: 'beats/tools.js', line: 11 });
    const tool = rr.find((r) => r.method === 'B.lib.tools.tool')!;
    expect(tool).toMatchObject({ lock: 'helper', editable: [], count: 1, calls: 11 });
    expect(tool.loc!.file).not.toBe('beats/tools.js');
  });

  it('counts the line.fifteen loop sites 9 times and the line.title words row once', () => {
    const loop = talkCues(talk, rec, { ref: 'line.fifteen' }).filter((r) => r.lock === 'loop');
    expect(loop.map((r) => r.count)).toEqual([9, 9, 9, 9]);
    const words = talkCues(talk, rec, { ref: 'line.title' }).find((r) => r.method === 'words')!;
    expect(words).toMatchObject({ count: 1, calls: 2, sel: '#t-h', lock: null });
  });

  it('filters rows by target element key', () => {
    const eye = talkCues(talk, rec, { target: '#c5-eye' });
    expect(eye.length).toBeGreaterThan(0);
    expect(eye.every((r) => r.targets.includes('#c5-eye'))).toBe(true);
    expect(eye.some((r) => r.beat === 'tools.rr' && r.method === 'in')).toBe(true);
  });
});

const SCENE = '<div class="scene"><h1 id="h">a</h1><p class="row">1</p><p class="row">2</p><b id="n">0</b></div>';

describe('talkCues on small talks', () => {
  it('keeps a site that never ran with count 0 and no times', () => {
    const t = oneChapter([['x', `  B.in('#h', 0.5);\n  if (false) B.out('#n', 1);`]], SCENE);
    const rows = talkCues(t, recordTalk(t));
    expect(rows.map((r) => [r.method, r.count, r.start, r.end, r.targets, r.lock])).toEqual([
      ['in', 1, 0.5, 1.5, ['#h'], null],
      ['out', 0, null, null, [], 'conditional'],
    ]);
  });

  it('maps calls of a helper defined in the beats file to the helper call site', () => {
    const t = oneChapter([['x', `  pop(B, 1);\n  pop(B, 2);`]], SCENE);
    const motion = t.chapters[0]!.motion!;
    const helper = `function pop(B, t) {\n  B.in('#h', t);\n}\n`;
    const withHelper = { ...t, chapters: [{ ...t.chapters[0]!, motion: { ...motion, text: helper + motion.text } }] };
    const rows = talkCues(withHelper, recordTalk(withHelper));
    expect(rows.map((r) => [r.method, r.lock, r.count, r.start])).toEqual([['pop', 'helper', 1, 1], ['pop', 'helper', 1, 2]]);
  });

  it('maps frames after a lone CR or a U+2028 to the right site', () => {
    for (const body of ["  B.in('#h', 0);\r  B.out('#h', 2);", "  /* a\u2028b */ B.in('#h', 0);\u2029  B.out('#n', 1);"]) {
      const t = oneChapter([['x', body]], SCENE);
      const rec = recordTalk(t);
      const rows = talkCues(t, rec);
      expect(rows.map((r) => [r.method, r.count])).toEqual([['in', 1], ['out', 1]]);
      expect(rows.reduce((n, r) => n + r.calls, 0)).toBe(rec.beats.get('c.x')!.calls.length);
    }
  });

  it('counts a helper site by its runs, not its engine calls', () => {
    const t = oneChapter([['x', `  for (let i = 0; i < 3; i++) pop(B, i);\n  const f = () => pop(B, 5);\n  f();\n  f();`]], SCENE);
    const motion = t.chapters[0]!.motion!;
    const helper = `function pop(B, t) {\n  B.in('#h', t);\n  B.out('#h', t + 1);\n}\n`;
    const withHelper = { ...t, chapters: [{ ...t.chapters[0]!, motion: { ...motion, text: helper + motion.text } }] };
    const rows = talkCues(withHelper, recordTalk(withHelper));
    expect(rows.map((r) => [r.method, r.lock, r.count, r.calls])).toEqual([['pop', 'loop', 3, 6], ['pop', 'helper', 2, 4]]);
  });

  it('flags a B.set that writes opacity as animating it, and one that does not as not', () => {
    const t = oneChapter([['x', `  B.set('#h', 0, { style: { opacity: 0 } });\n  B.set('#n', 1, { text: 'x' });\n  B.set('#o', 2, { opacity: 0 });`]], SCENE);
    expect(talkCues(t, recordTalk(t)).map((r) => [r.method, r.sel, r.opacity])).toEqual([['set', '#h', true], ['set', '#n', false], ['set', '#o', false]]);
  });

  it('turns effect build steps into build rows with their step index', () => {
    const spine = spineOf([{ id: 'c', scene: 'scenes/c.html', motion: 'beats/c.js', beats: [{ id: 'y', hold: 5, builds: [
      { sel: '#h', effect: 'in', t: 0.2 }, { sel: '.row', effect: 'out', start: 'after' },
    ] } as never] }]);
    const t = mini(spine, { 'scenes/c.html': SCENE, 'beats/c.js': `Talk.beat('c.y', (B) => {\n  B.show('#n', 0);\n});\n` });
    const rows = talkCues(t, recordTalk(t));
    expect(rows.map((r) => [r.origin, r.method, r.build])).toEqual([['js', 'show', undefined], ['build', 'in', 0], ['build', 'out', 1]]);
    expect(rows[1]).toMatchObject({ beat: 'c.y', sel: '#h', count: 1, start: 0.2, end: 1.2, targets: ['#h'], opacity: true, lock: null, editable: [] });
    expect(rows[2]).toMatchObject({ sel: '.row', start: 1.2, end: 1.8 });
    expect(rows[2]!.targets).toHaveLength(2);
    expect(talkCues(t, recordTalk(t), { target: '#h' }).map((r) => r.build)).toEqual([0]);
  });
});
