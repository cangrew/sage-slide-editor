import { describe, expect, it } from 'vitest';
import { deleteCue, locateCue, setCue } from '../src/cueedit.ts';
import { spineSources } from '../src/edit-spine.ts';
import { loadTalk, loadTalkFrom, memoryHost, talkFiles, type LoadedTalk } from '../src/load.ts';
import { applyToTexts, EditError } from '../src/patch.ts';
import { recordTalk } from '../src/record.ts';
import { ISSTA, oneChapter } from './helpers.ts';

const textsOf = (t: LoadedTalk) => Object.fromEntries(talkFiles(t).map((f) => [f.path, f.text]));
const codeOf = (f: () => unknown) => {
  try { f(); } catch (e) { return (e as EditError).code; }
  return 'no error';
};
const SCENE = '<div class="scene"><h1 id="h">x</h1><p id="p">y</p></div>';
const key = (method: string, sel: string | null, text: string, nth = 0) => ({ method, sel, nth, text });

describe('setCue on issta26 tools.rr', () => {
  const t = loadTalk(ISSTA), src = spineSources(t), texts = textsOf(t);
  const eye = key('in', '#c5-eye', "B.in('#c5-eye', 0.4, { dur: 0.8, y: 14 })");

  it('retimes with a minimal patch and an exact inverse', () => {
    const e = setCue(src, 'tools.rr', eye, { t: 0.6 });
    expect(e.patches).toHaveLength(1);
    expect(e.patches[0]!.newText).toBe('6');
    const out = applyToTexts(texts, e.patches);
    expect(out['beats/tools.js']).toContain("B.in('#c5-eye', 0.6, { dur: 0.8, y: 14 });");
    expect(applyToTexts(out, e.inverse)).toEqual(texts);
  });

  it('rewrites dur in the options object and swaps in to out, both reverting byte-identically', () => {
    const e = setCue(src, 'tools.rr', eye, { dur: 1.25, method: 'out' });
    const out = applyToTexts(texts, e.patches);
    expect(out['beats/tools.js']).toContain("B.out('#c5-eye', 0.4, { dur: 1.25, y: 14 });");
    expect(applyToTexts(out, e.inverse)).toEqual(texts);
  });

  it('rewrites a positional dur', () => {
    const e = setCue(src, 'tools.rr', key('anim', '#gl', "B.anim('#gl', 0.2, 0.4, [{ opacity: 0 }])"), { dur: 0.5 });
    expect(applyToTexts(texts, e.patches)['beats/tools.js']).toContain("B.anim('#gl', 0.2, 0.5, [{ opacity: 0 }]);");
  });

  it('refuses a helper row with cue-locked', () => {
    const k = key('B.lib.tools.tool', null, 'B.lib.tools.tool(B, 0, 1.2)');
    expect(codeOf(() => setCue(src, 'tools.rr', k, { t: 1 }))).toBe('cue-locked');
  });
});

describe('locateCue and setCue refusals', () => {
  const body = `  B.in('#h', 0.5, { dur: 1 });
  [1, 2].forEach((i) => B.in('#p', i));
  B.in('#p', k + 1, { dur: 0.5 });
  B.show('#h', 1);
  B.show('#p', 2, { op: 0.5 });`;
  const src = spineSources(oneChapter([['x', body]], SCENE));

  it('refuses a loop row with cue-locked', () => {
    expect(codeOf(() => setCue(src, 'c.x', key('in', '#p', 'B.in(\'#p\', i)'), { t: 1 }))).toBe('cue-locked');
  });

  it('refuses a computed field with cue-locked but still writes a literal one', () => {
    const k = key('in', '#p', "B.in('#p', k + 1, { dur: 0.5 })", 1);
    expect(codeOf(() => setCue(src, 'c.x', k, { t: 2 }))).toBe('cue-locked');
    expect(setCue(src, 'c.x', k, { dur: 2 }).patches.map((p) => p.newText)).toEqual(['2']);
  });

  it('refuses a stale text guard with cue-stale and an unknown key with cue-not-found', () => {
    expect(codeOf(() => locateCue(src, 'c.x', key('in', '#h', "B.in('#h', 0.4, { dur: 1 })")))).toBe('cue-stale');
    expect(codeOf(() => locateCue(src, 'c.x', key('in', '#h', "B.in('#h', 0.5, { dur: 1 })", 1)))).toBe('cue-not-found');
  });

  it('refuses a cross-family swap from in to show, and a swap the options do not fit', () => {
    const k = key('in', '#h', "B.in('#h', 0.5, { dur: 1 })");
    expect(codeOf(() => setCue(src, 'c.x', k, { method: 'show' }))).toBe('cue-cross-family');
    expect(codeOf(() => setCue(src, 'c.x', k, { method: 'set' }))).toBe('cue-cross-family');
    const show = key('show', '#p', "B.show('#p', 2, { op: 0.5 })");
    expect(codeOf(() => setCue(src, 'c.x', show, { method: 'hide' }))).toBe('cue-bad-swap');
    const s = spineSources(oneChapter([['x', "  B.in('#p', 1, { op: k });\n  B.in('#h', 1, { x: k });"]], SCENE));
    expect(codeOf(() => setCue(s, 'c.x', key('in', '#p', "B.in('#p', 1, { op: k })"), { method: 'out' }))).toBe('cue-bad-swap');
    expect(codeOf(() => setCue(s, 'c.x', key('in', '#h', "B.in('#h', 1, { x: k })"), { method: 'words' }))).toBe('cue-bad-swap');
  });

  it('refuses non-literal values and unknown fields', () => {
    const k = key('show', '#h', "B.show('#h', 1)");
    expect(codeOf(() => setCue(src, 'c.x', k, { t: Number.NaN }))).toBe('cue-unsafe-value');
    expect(codeOf(() => setCue(src, 'c.x', k, { t: '1); alert(1' as unknown as number }))).toBe('cue-unsafe-value');
    expect(codeOf(() => setCue(src, 'c.x', k, { sel: '#p' } as never))).toBe('cue-bad-field');
  });
});

describe('setCue on a cue inside a larger expression', () => {
  const body = "  B.in('#h', 0.5), B.show('#p', 1);\n  foo(B.in('#p', 0.5), 2);\n  B.out('#h', 0.5) || 0;\n  B?.out('#p', 0.5);";
  const t = oneChapter([['x', body]], SCENE), src = spineSources(t), texts = textsOf(t);

  it.each([
    [key('in', '#h', "B.in('#h', 0.5)"), "B.in('#h', 1), B.show('#p', 1);"],
    [key('in', '#p', "B.in('#p', 0.5)"), "foo(B.in('#p', 1), 2);"],
    [key('out', '#h', "B.out('#h', 0.5)"), "B.out('#h', 1) || 0;"],
    [key('out', '#p', "B?.out('#p', 0.5)"), "B?.out('#p', 1);"],
  ])('retimes %j', (k, want) => {
    const e = setCue(src, 'c.x', k, { t: 1 });
    const out = applyToTexts(texts, e.patches);
    expect(Object.values(out).join('\n')).toContain(want);
    expect(applyToTexts(out, e.inverse)).toEqual(texts);
  });

  it('inserts the options argument for a dur with no options slot', () => {
    const e = setCue(src, 'c.x', key('in', '#h', "B.in('#h', 0.5)"), { dur: 2 });
    expect(applyToTexts(texts, e.patches)['beats/c.js']).toContain("B.in('#h', 0.5, { dur: 2 }), B.show('#p', 1);");
  });
});

describe('setCue options', () => {
  const multi = "{\n    dur: 1,\n    y: 20,\n  }";
  const rows: [string, string, Record<string, unknown>, string][] = [
    ['replaces a value', "B.in('#h', 1, { dur: 1, y: 20 })", { y: 5 }, "B.in('#h', 1, { dur: 1, y: 5 })"],
    ['appends a key', "B.in('#h', 1, { dur: 1 })", { ease: 'inOut' }, `B.in('#h', 1, { dur: 1, ease: "inOut" })`],
    ['removes a middle key', "B.in('#h', 1, { dur: 1, y: 20, x: 3 })", { y: null }, "B.in('#h', 1, { dur: 1, x: 3 })"],
    ['removes a final key', "B.in('#h', 1, { dur: 1, y: 20 })", { y: null }, "B.in('#h', 1, { dur: 1 })"],
    ['removes the last key leaving {}', "B.in('#h', 1, { y: 20 })", { y: null }, "B.in('#h', 1, {})"],
    ['removes every key leaving {}', "B.in('#h', 1, { dur: 1, y: 20 })", { dur: null, y: null }, "B.in('#h', 1, {})"],
    ['inserts the options argument', "B.in('#h', 1)", { y: 0, op: 0.5 }, "B.in('#h', 1, { y: 0, op: 0.5 })"],
    ['adds to an empty object', "B.in('#h', 1, {})", { x: -4 }, "B.in('#h', 1, { x: -4 })"],
    ['ignores removing a missing key', "B.in('#h', 1)", { y: null }, "B.in('#h', 1)"],
    ['replaces a repeated key at its last occurrence', "B.in('#h', 1, { y: 1, y: 2 })", { y: 3 }, "B.in('#h', 1, { y: 1, y: 3 })"],
    ['removes every occurrence of a repeated key', "B.in('#h', 1, { y: 1, dur: 2, y: 3 })", { y: null }, "B.in('#h', 1, { dur: 2 })"],
    ['replaces in a multi-line object', `B.in('#h', 1, ${multi})`, { y: 7 }, "B.in('#h', 1, {\n    dur: 1,\n    y: 7,\n  })"],
    ['appends to a multi-line object', `B.in('#h', 1, ${multi})`, { x: 2 }, "B.in('#h', 1, {\n    dur: 1,\n    y: 20,\n    x: 2,\n  })"],
    ['removes from a multi-line object', `B.in('#h', 1, ${multi})`, { dur: null }, "B.in('#h', 1, {\n    y: 20,\n  })"],
    ['removes the final key of a multi-line object', `B.in('#h', 1, ${multi})`, { y: null }, "B.in('#h', 1, {\n    dur: 1,\n  })"],
    ['escapes a string value', "B.in('#h', 1)", { ease: '</script>' }, `B.in('#h', 1, { ease: "\\u003c/script>" })`],
    ['writes count options after its positionals', "B.count('#h', 1, 2, 10)", { from: 5 }, "B.count('#h', 1, 2, 10, { from: 5 })"],
  ];

  it.each(rows)('%s', (_name, call, opts, want) => {
    const t = oneChapter([['x', `  ${call};`]], SCENE), texts = textsOf(t);
    const method = call.slice(2, call.indexOf('('));
    const e = setCue(spineSources(t), 'c.x', key(method, '#h', call), { opts } as never);
    const out = applyToTexts(texts, e.patches);
    expect(out['beats/c.js']).toContain(`  ${want};`);
    expect(applyToTexts(out, e.inverse)).toEqual(texts);
  });

  it('combines a retime, a swap and options into one reversible edit', () => {
    const t = oneChapter([['x', "  B.in('#h', 1, { dur: 1, y: 20 });"]], SCENE), texts = textsOf(t);
    const e = setCue(spineSources(t), 'c.x', key('in', '#h', "B.in('#h', 1, { dur: 1, y: 20 })"), { t: 2, method: 'out', opts: { y: null, x: 1 } });
    const out = applyToTexts(texts, e.patches);
    expect(out['beats/c.js']).toContain("B.out('#h', 2, { dur: 1, x: 1 });");
    expect(applyToTexts(out, e.inverse)).toEqual(texts);
  });

  it('removes an option the swapped-to method lacks and reverts byte-identically', () => {
    const t = oneChapter([['x', "  B.in('#h', 1, { op: 1 });"]], SCENE), texts = textsOf(t);
    const e = setCue(spineSources(t), 'c.x', key('in', '#h', "B.in('#h', 1, { op: 1 })"), { method: 'out', opts: { op: null } });
    const out = applyToTexts(texts, e.patches);
    expect(out['beats/c.js']).toContain("B.out('#h', 1, {});");
    expect(applyToTexts(out, e.inverse)).toEqual(texts);
  });

  const swaps = spineSources(oneChapter([['x', "  B.in('#h', 1);\n  B.show('#p', 1);"]], SCENE));
  it.each([
    ['an option the swapped-to method lacks', key('in', '#h', "B.in('#h', 1)"), 'words', { op: 0.5 }, 'cue-bad-field'],
    ['an op on out', key('in', '#h', "B.in('#h', 1)"), 'out', { op: 0.5 }, 'cue-bad-field'],
    ['options on a swap to hide', key('show', '#p', "B.show('#p', 1)"), 'hide', { op: 0.3 }, 'cue-no-options-slot'],
  ])('refuses a swap with %s', (_name, k, method, opts, code) => {
    expect(codeOf(() => setCue(swaps, 'c.x', k, { method, opts }))).toBe(code);
  });

  it.each([
    ['a method property', "B.out('#h', 1, { op() {} })", 'out', { method: 'in', opts: { op: 5 } }],
    ['a shorthand property', "B.out('#h', 1, { op })", 'out', { method: 'in', opts: { op: 5 } }],
    ['a computed value', "B.out('#h', 1, { op: f() })", 'out', { method: 'in', opts: { op: 5 } }],
    ['an earlier computed occurrence', "B.in('#h', 1, { y: f(), y: 1 })", 'in', { opts: { y: null } }],
  ])('refuses to write over %s with cue-locked', (_name, call, method, set) => {
    const s = spineSources(oneChapter([['x', `  ${call};`]], SCENE));
    expect(codeOf(() => setCue(s, 'c.x', key(method, '#h', call), set))).toBe('cue-locked');
  });

  it('adds an option on issta26 tools.rr and reverts byte-identically', () => {
    const t = loadTalk(ISSTA), texts = textsOf(t);
    const e = setCue(spineSources(t), 'tools.rr', key('in', '#c5-eye', "B.in('#c5-eye', 0.4, { dur: 0.8, y: 14 })"), { opts: { ease: 'inOut', y: null } });
    const out = applyToTexts(texts, e.patches);
    expect(out['beats/tools.js']).toContain(`B.in('#c5-eye', 0.4, { dur: 0.8, ease: "inOut" });`);
    expect(applyToTexts(out, e.inverse)).toEqual(texts);
  });

  const body = "  B.hide('#h', 1);\n  B.in('#h', 1, { ...o });\n  B.anim('#p', 1, 2);\n  B.in('#p', 1, { y: 1 });";
  const src = spineSources(oneChapter([['x', body]], SCENE));
  const inP = key('in', '#p', "B.in('#p', 1, { y: 1 })");
  it.each([
    ['an unsafe value', inP, { y: { toString: 1 } }, 'cue-unsafe-value'],
    ['a value of the wrong type', inP, { y: '1); alert(1' }, 'cue-unsafe-value'],
    ['a non-finite number', inP, { y: Number.POSITIVE_INFINITY }, 'cue-unsafe-value'],
    ['a prototype key', inP, JSON.parse('{"__proto__": 1}'), 'cue-bad-field'],
    ['an unknown key', inP, { 'y: 1, z': 2 }, 'cue-bad-field'],
    ['a method with no options slot', key('hide', '#h', "B.hide('#h', 1)"), { y: 1 }, 'cue-no-options-slot'],
    ['a missing positional before the options slot', key('anim', '#p', "B.anim('#p', 1, 2)"), { ease: 'in' }, 'cue-no-options-slot'],
    ['a spread in the options', key('in', '#h', "B.in('#h', 1, { ...o })"), { y: 1 }, 'cue-spread'],
  ])('refuses %s', (_name, k, opts, code) => {
    expect(codeOf(() => setCue(src, 'c.x', k, { opts } as never))).toBe(code);
  });

  it('refuses an options key on a loop row with cue-locked', () => {
    const s = spineSources(oneChapter([['x', "  [1].forEach((i) => B.in('#p', i));"]], SCENE));
    expect(codeOf(() => setCue(s, 'c.x', key('in', '#p', "B.in('#p', i)"), { opts: { y: 1 } }))).toBe('cue-locked');
  });
});

describe('setCue and the recorder', () => {
  it('moves the recorded start of the call', () => {
    const t = oneChapter([['x', "  B.in('#h', 0.5, { dur: 1 });"]], SCENE), texts = textsOf(t);
    const e = setCue(spineSources(t), 'c.x', key('in', '#h', "B.in('#h', 0.5, { dur: 1 })"), { t: 1.5 });
    const startOf = (lt: LoadedTalk) => {
      const r = recordTalk(lt);
      return r.beats.get('c.x')!.calls[0]!.start - r.beats.get('c.x')!.start;
    };
    expect(startOf(t)).toBe(0.5);
    expect(startOf(loadTalkFrom(memoryHost(applyToTexts(texts, e.patches))))).toBe(1.5);
  });
});

describe('deleteCue', () => {
  const del = (body: string, k: ReturnType<typeof key>) => {
    const t = oneChapter([['x', body]], SCENE), texts = textsOf(t);
    const e = deleteCue(spineSources(t), 'c.x', k);
    const out = applyToTexts(texts, e.patches);
    expect(applyToTexts(out, e.inverse)).toEqual(texts);
    return out['beats/c.js'];
  };

  it('removes the dfb.before B.anim(\'#gl\') line with its comment and reverts byte-identically', () => {
    const t = loadTalk(ISSTA), texts = textsOf(t);
    const k = key('anim', '#gl', "B.anim('#gl', 0.1, 0.3, [{ opacity: 0 }, { opacity: 1 }])");
    const e = deleteCue(spineSources(t), 'dfb.before', k);
    const out = applyToTexts(texts, e.patches);
    expect(out['beats/dfb.js']).toContain("  B.lib.device.rigShow(B, 0.4, true);\n  B.in('#c4-mh', 0.7, { dur: 0.9, y: 14 });\n");
    expect(out['beats/dfb.js']).not.toContain('GPSLogger is on screen');
    expect(applyToTexts(out, e.inverse)).toEqual(texts);
  });

  const delMotion = (motion: string, k: ReturnType<typeof key>) => {
    const lt = loadTalkFrom(memoryHost({ ...textsOf(oneChapter([['x', '']], SCENE)), 'beats/c.js': motion }));
    const e = deleteCue(spineSources(lt), 'c.x', k);
    const out = applyToTexts(textsOf(lt), e.patches);
    expect(applyToTexts(out, e.inverse)).toEqual(textsOf(lt));
    return out['beats/c.js'];
  };
  const inH = key('in', '#h', "B.in('#h', 0.5)");

  it('turns an expression body into {}', () => {
    expect(delMotion("Talk.beat('c.x', (B) => B.in('#h', 0.5));\n", inH)).toBe("Talk.beat('c.x', (B) => {});\n");
  });

  it('finds the real arrow when a comment between it and the body contains =>', () => {
    expect(delMotion("Talk.beat('c.x', (B) => /* => */ B.in('#h', 0.5));\n", inH)).toBe("Talk.beat('c.x', (B) => {});\n");
    expect(delMotion("Talk.beat('c.x', (B) => // a=>b\n  B.in('#h', 0.5));\n", inH)).toBe("Talk.beat('c.x', (B) => {});\n");
  });

  it('deletes statements in a CRLF file the same way as in an LF file', () => {
    const crlf = (s: string) => s.replace(/\n/g, '\r\n');
    const bare = "Talk.beat('c.x', (B) => {\n  B.in('#h', 0.5);\n  B.show('#p', 1);\n});\n";
    expect(delMotion(crlf(bare), inH)).toBe(crlf("Talk.beat('c.x', (B) => {\n  B.show('#p', 1);\n});\n"));
    const blank = "Talk.beat('c.x', (B) => {\n  B.in('#h', 0.5); // c\n\n  B.show('#p', 1);\n});\n";
    expect(delMotion(blank, inH)).toBe("Talk.beat('c.x', (B) => {\n  B.show('#p', 1);\n});\n");
    expect(delMotion(crlf(blank), inH)).toBe(crlf("Talk.beat('c.x', (B) => {\n  B.show('#p', 1);\n});\n"));
  });

  it('refuses a statement that shares its line with a distinct message', () => {
    const lt = loadTalkFrom(memoryHost({ ...textsOf(oneChapter([['x', '']], SCENE)), 'beats/c.js': "Talk.beat('c.x', (B) => { B.in('#h', 0.5); });\n" }));
    expect(() => deleteCue(spineSources(lt), 'c.x', inH)).toThrow(/shares its line with other code/);
    expect(codeOf(() => deleteCue(spineSources(lt), 'c.x', inH))).toBe('cue-not-statement');
  });

  it('removes the last statement and the blank line above it', () => {
    const out = del("  B.in('#h', 0.5);\n\n  B.show('#p', 1);", key('show', '#p', "B.show('#p', 1)"));
    expect(out).toContain("(B) => {\n  B.in('#h', 0.5);\n});");
  });

  it('keeps a single blank line between the groups around a deleted statement', () => {
    const out = del("  B.in('#h', 0.5);\n\n  B.in('#p', 1);\n\n  B.show('#p', 1);", key('in', '#p', "B.in('#p', 1)"));
    expect(out).toContain("  B.in('#h', 0.5);\n\n  B.show('#p', 1);\n");
  });

  it('refuses a call inside a larger expression with cue-not-statement', () => {
    const body = "  B.in('#h', 0.5), B.show('#p', 1);\n  foo(B.in('#p', 0.5), 2);\n  B.out('#h', 0.5) || 0;\n  B.hide('#h', 1); B.hide('#p', 1);";
    const src = spineSources(oneChapter([['x', body]], SCENE));
    for (const k of [key('in', '#h', "B.in('#h', 0.5)"), key('in', '#p', "B.in('#p', 0.5)"), key('out', '#h', "B.out('#h', 0.5)"), key('hide', '#p', "B.hide('#p', 1)")]) {
      expect(codeOf(() => deleteCue(src, 'c.x', k))).toBe('cue-not-statement');
    }
  });

  it('refuses a delete that would let ASI join its neighbours, but allows a terminated one', () => {
    const k = key('in', '#h', "B.in('#h', 0.5)");
    const src = spineSources(oneChapter([['x', "  x = y\n  B.in('#h', 0.5);\n  [1, 2].forEach(f);"]], SCENE));
    expect(codeOf(() => deleteCue(src, 'c.x', k))).toBe('cue-not-statement');
    expect(del("  x = y;\n  B.in('#h', 0.5);\n  [1, 2].forEach(f);", k)).toContain("  x = y;\n  [1, 2].forEach(f);\n");
  });

  it('deletes an optional-chain statement and refuses a locked loop row', () => {
    expect(del("  B?.out('#p', 0.5);\n  B.in('#h', 1);", key('out', '#p', "B?.out('#p', 0.5)"))).toContain("(B) => {\n  B.in('#h', 1);\n});");
    const src = spineSources(oneChapter([['x', "  [1].forEach((i) => B.in('#p', i));"]], SCENE));
    expect(codeOf(() => deleteCue(src, 'c.x', key('in', '#p', "B.in('#p', i)")))).toBe('cue-locked');
  });
});
