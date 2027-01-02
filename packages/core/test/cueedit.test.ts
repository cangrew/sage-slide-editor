import { describe, expect, it } from 'vitest';
import { deleteCue, insertCue, locateCue, setCue, type NewCue } from '../src/cueedit.ts';
import { spineSources } from '../src/edit-spine.ts';
import { loadTalk, loadTalkFrom, memoryHost, talkFiles, type LoadedTalk } from '../src/load.ts';
import { applyToTexts, EditError } from '../src/patch.ts';
import { recordTalk } from '../src/record.ts';
import { ISSTA, mini, oneChapter, spineOf } from './helpers.ts';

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

describe('insertCue into an existing registration', () => {
  const t = loadTalk(ISSTA), src = spineSources(t), texts = textsOf(t);

  it('appends a statement to a block body with the previous indentation, options in CUE_OPTIONS order', () => {
    const e = insertCue(src, 'tools.rr', { method: 'in', sel: '#tin', t: 2, dur: 0.5, opts: { ease: 'in', y: 10 } });
    const out = applyToTexts(texts, e.patches)['beats/tools.js']!;
    expect(out).toContain('  B.lib.tools.tool(B, 0, 1.2);\n  B.in("#tin", 2, { dur: 0.5, y: 10, ease: "in" });\n});\n');
  });

  it('turns an expression body into a block, keeping the trailing comment', () => {
    const e = insertCue(src, 'tools.ntr', { method: 'show', sel: '#tin', t: 0.2 });
    const out = applyToTexts(texts, e.patches)['beats/tools.js']!;
    expect(out).toContain("Talk.beat('tools.ntr', (B) => {\n  B.lib.tools.tool(B, 1, 0.4);\n  B.show(\"#tin\", 0.2);\n});   // @143.1\n");
  });

  it('inserts into an empty block', () => {
    const lt = oneChapter([['x', '']], SCENE), tx = textsOf(lt);
    const e = insertCue(spineSources(lt), 'c.x', { method: 'hide', sel: '#h', t: 1 });
    expect(applyToTexts(tx, e.patches)['beats/c.js']).toContain('(B) => {\n\n  B.hide("#h", 1);\n});');
    expect(applyToTexts(applyToTexts(tx, e.patches), e.inverse)).toEqual(tx);
  });

  const withBeat = (code: string) => {
    const tx = textsOf(oneChapter([['x', '']], SCENE));
    return loadTalkFrom(memoryHost({ ...tx, 'beats/c.js': code }));
  };
  const oneLine = () => withBeat("Talk.beat('c.x', (B) => { /* c */ });\n");
  const insertInto = (code: string, cue = { method: 'in', sel: '#p', t: 1 } as NewCue) => {
    const lt = withBeat(code), tx = textsOf(lt), e = insertCue(spineSources(lt), 'c.x', cue);
    const out = applyToTexts(tx, e.patches);
    expect(applyToTexts(out, e.inverse)).toEqual(tx);
    return { out: out['beats/c.js']!, calls: recordTalk(loadTalkFrom(memoryHost(out))).beats.get('c.x')!.calls };
  };

  it.each([
    ['a parenthesized body', "Talk.beat('c.x', (B) => (B.in('#h', 0.5)));\n", "Talk.beat('c.x', (B) => {\n  B.in('#h', 0.5);\n  B.in(\"#p\", 1);\n});\n"],
    ['a body on its own line', "Talk.beat('c.x', (B) =>\n  B.in('#h', 0.5));\n", "Talk.beat('c.x', (B) => {\n  B.in('#h', 0.5);\n  B.in(\"#p\", 1);\n});\n"],
    ['a trailing return', "Talk.beat('c.x', (B) => {\n  B.in('#h', 0.5);\n  return;\n});\n", "  B.in('#h', 0.5);\n  B.in(\"#p\", 1);\n  return;\n"],
    ['CRLF line endings', "Talk.beat('c.x', (B) => {\r\n  B.in('#h', 0.5);\r\n});\r\n", "{\r\n  B.in('#h', 0.5);\r\n  B.in(\"#p\", 1);\r\n});\r\n"],
  ])('inserts into %s so the call runs', (_, code, want) => {
    const { out, calls } = insertInto(code);
    expect(out).toContain(want);
    expect(calls.map((c) => c.sel)).toEqual(['#h', '#p']);
  });

  it('refuses a dur or option value whose type does not match its default', () => {
    const code = "Talk.beat('c.x', (B) => {\n  B.in('#h', 0.5);\n});\n";
    expect(codeOf(() => insertInto(code, { method: 'in', sel: '#p', t: 1, dur: '2' as never }))).toBe('cue-unsafe-value');
    expect(codeOf(() => insertInto(code, { method: 'in', sel: '#p', t: 1, opts: { y: 'abc' } }))).toBe('cue-unsafe-value');
  });

  it.each([
    ['a block holding only a comment', '  // todo later', '(B) => {\n  // todo later\n  B.hide("#h", 1);\n});'],
    ['a one-line block with a comment', null, '(B) => { /* c */\n  B.hide("#h", 1);\n});'],
  ])('keeps the comments of %s', (_, body, want) => {
    const lt = body === null ? oneLine() : oneChapter([['x', body]], SCENE), tx = textsOf(lt);
    const e = insertCue(spineSources(lt), 'c.x', { method: 'hide', sel: '#h', t: 1 });
    expect(applyToTexts(tx, e.patches)['beats/c.js']).toContain(want);
    expect(applyToTexts(applyToTexts(tx, e.patches), e.inverse)).toEqual(tx);
  });

  it.each(['tools.rr', 'tools.ntr'])('insert then delete (the inverse) restores %s byte-identically', (ref) => {
    const e = insertCue(src, ref, { method: 'out', sel: '#tin', t: 1, dur: 0.3 });
    expect(applyToTexts(applyToTexts(texts, e.patches), e.inverse)).toEqual(texts);
  });

  it('is seen by recordTalk', () => {
    const lt = oneChapter([['x', "  B.in('#h', 0.5);"]], SCENE);
    const e = insertCue(spineSources(lt), 'c.x', { method: 'in', sel: '#p', t: 1.5, dur: 0.5 });
    const r = recordTalk(loadTalkFrom(memoryHost(applyToTexts(textsOf(lt), e.patches))));
    const beat = r.beats.get('c.x')!, call = beat.calls.at(-1)!;
    expect(beat.calls).toHaveLength(2);
    expect([call.method, call.sel, call.start - beat.start, call.end - call.start]).toEqual(['in', '#p', 1.5, 0.5]);
  });

  it('writes a selector containing quotes and a script end as a safe string literal', () => {
    const sel = `#a'b"c</script>\u2028`;
    const e = insertCue(src, 'tools.rr', { method: 'in', sel, t: 1, opts: { ease: "x');alert(1)//" } });
    const call = applyToTexts(texts, e.patches)['beats/tools.js']!.split('\n').find((l) => l.includes('#a'))!;
    expect(call).toBe('  B.in("#a\'b\\"c\\u003c/script>\\u2028", 1, { ease: "x\');alert(1)//" });');
  });

  it('refuses a method outside CUE_OPTIONS, an unknown option key and a non-literal value', () => {
    expect(codeOf(() => insertCue(src, 'tools.rr', { method: 'at', sel: '#h', t: 1 }))).toBe('cue-bad-method');
    expect(codeOf(() => insertCue(src, 'tools.rr', { method: 'tween', sel: null, t: 1, dur: 1 }))).toBe('cue-bad-method');
    expect(codeOf(() => insertCue(src, 'tools.rr', { method: 'in', sel: '#h', t: 1, opts: { __proto__x: 1 } }))).toBe('cue-bad-key');
    expect(codeOf(() => insertCue(src, 'tools.rr', { method: 'show', sel: '#h', t: 1, dur: 1 }))).toBe('cue-bad-key');
    expect(codeOf(() => insertCue(src, 'tools.rr', { method: 'in', sel: '#h', t: '1)' as unknown as number }))).toBe('cue-unsafe-value');
    expect(codeOf(() => insertCue(src, 'tools.rr', { method: 'in', sel: 5 as unknown as string, t: 1 }))).toBe('cue-unsafe-value');
    expect(codeOf(() => insertCue(src, 'tools.rr', { method: 'type', sel: '#h', t: 1 }))).toBe('cue-unsafe-value');
    expect(codeOf(() => insertCue(src, 'tools.rr', { method: 'in', sel: '#h', t: 1, opts: { y: null } as never }))).toBe('cue-unsafe-value');
    expect(codeOf(() => insertCue(src, 'nope.x', { method: 'in', sel: '#h', t: 1 }))).not.toBe('no error');
  });
});

describe('insertCue creating a registration', () => {
  const beats = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const talkWith = (motion: string | null) => mini(
    spineOf([{ id: 'c', scene: 'scenes/c.html', ...(motion === null ? {} : { motion: 'beats/c.js' }), beats }]),
    { 'scenes/c.html': SCENE, ...(motion === null ? {} : { 'beats/c.js': motion }) },
  );
  const reg = (id: string) => `Talk.beat('c.${id}', (B) => {\n  B.in('#h', 0.5);\n});\n`;
  const insertNew = (motion: string, ref: string) => {
    const lt = talkWith(motion), tx = textsOf(lt);
    const e = insertCue(spineSources(lt), ref, { method: 'show', sel: '#p', t: 1 });
    const out = applyToTexts(tx, e.patches);
    expect(applyToTexts(out, e.inverse)).toEqual(tx);
    const r = recordTalk(loadTalkFrom(memoryHost(out))).beats.get(ref)!;
    expect(r.calls.map((c) => [c.method, c.sel])).toEqual([['show', '#p']]);
    return out['beats/c.js'];
  };
  const created = (id: string) => `Talk.beat('c.${id}', (B) => {\n  B.show("#p", 1);\n});\n`;

  it('adds the registration of a middle beat after the previous beat in spine order', () => {
    expect(insertNew(`${reg('a')}\n${reg('c')}`, 'c.b')).toBe(`${reg('a')}\n${created('b')}\n${reg('c')}`);
  });

  it('adds the registration of the first beat before the next registered beat', () => {
    expect(insertNew(`${reg('b')}\n${reg('c')}`, 'c.a')).toBe(`${created('a')}\n${reg('b')}\n${reg('c')}`);
  });

  it('adds the registration to an empty motion file', () => {
    expect(insertNew('', 'c.a')).toBe(created('a'));
  });

  it('keeps CRLF line endings on every placement path', () => {
    const crlf = (s: string) => s.replace(/\n/g, '\r\n');
    expect(insertNew(crlf(`${reg('a')}\n${reg('c')}`), 'c.b')).toBe(crlf(`${reg('a')}\n${created('b')}\n${reg('c')}`));
    expect(insertNew(crlf(`${reg('b')}\n${reg('c')}`), 'c.a')).toBe(crlf(`${created('a')}\n${reg('b')}\n${reg('c')}`));
    for (const head of ['// c\n', '// c\n\n']) {
      expect(insertNew(crlf(head), 'c.a')).toBe(crlf(`// c\n\n${created('a')}`));
    }
  });

  it('leaves one blank line after a last registration with no final newline', () => {
    expect(insertNew(reg('a').trimEnd(), 'c.b')).toBe(`${reg('a')}\n${created('b')}`);
  });

  it('refuses a slot that a comment or template literal opened after the previous beat', () => {
    const show = { method: 'show', sel: '#p', t: 1 };
    for (const tail of [' /* x\n y */\n', ' const s = `\nz`;\n']) {
      const src = spineSources(talkWith(reg('a').trimEnd() + tail));
      expect(codeOf(() => insertCue(src, 'c.b', show))).toBe('cue-no-slot');
    }
  });

  it('refuses a beat whose registration the static scan cannot resolve', () => {
    const body = "(B) => {\n  B.in('#h', 0.5);\n}";
    for (const motion of [`Talk.beat(\`c.b\`, ${body});\n`, `(() => { Talk.beat('c.b', ${body}); })();\n`, `const id = 'c.b';\nTalk.beat(id, ${body});\n`]) {
      const src = spineSources(talkWith(motion));
      expect(codeOf(() => insertCue(src, 'c.b', { method: 'show', sel: '#p', t: 1 }))).toBe('cue-no-slot');
    }
  });

  it('refuses a chapter with no motion file with no-motion-file', () => {
    const src = spineSources(talkWith(null));
    expect(codeOf(() => insertCue(src, 'c.b', { method: 'show', sel: '#p', t: 1 }))).toBe('no-motion-file');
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
