// talk_edit (F5.9): Claude's whitelisted leaf ops of talk.edit on a real Session (a temp copy of
// the ISSTA fixture). Each op writes through the same core edit as the GUI, labelled Claude's, and
// its inverse restores every byte. Ops outside CLAUDE_EDIT_OPS write nothing.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLAUDE_EDIT_OPS } from '../src/claude/edit-tools.ts';
import { talkTools, type ToolContext } from '../src/claude/tools.ts';
import { spineToolBeat } from '../src/claude/translate.ts';
import type { EditParams, EditResult } from '../src/protocol.ts';
import { sageCore } from '../src/sage-core.ts';
import { Session } from '../src/session.ts';
import { tempTalk } from './helpers.ts';

const SOURCES = (root: string) => {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, e.name), rel = path.relative(root, abs);
      if (rel === 'build' || rel === '.sage') continue;
      if (e.isDirectory()) walk(abs); else if (!/\.(png|jpe?g|woff2?)$/.test(e.name)) out[rel] = fs.readFileSync(abs, 'utf8');
    }
  };
  walk(root);
  return out;
};

const EYE = { method: 'in', sel: '#c5-eye', nth: 0, text: "B.in('#c5-eye', 0.4, { dur: 0.8, y: 14 })" };
const TIN = { method: 'in', sel: '#tin', nth: 0, text: "B.in('#tin', 0.6, { dur: 1, x: -30, y: 0 })" };

describe('talk_edit', () => {
  const t = tempTalk();
  let session: Session;
  const sent: { p: EditParams; r: EditResult }[] = [];
  const ctx = {
    talkRoot: t.root,
    edit: async (p: EditParams) => { const r = await session.edit(p, 'claude'); sent.push({ p, r }); return r; },
  } as unknown as ToolContext;
  const tool = talkTools(ctx).find((x) => x.name === 'talk_edit')!;
  const call = async (op: string, args: Record<string, unknown>) => {
    const r = await tool.handler({ op, args });
    return { text: r.content.map((c) => c.text).join('\n'), isError: !!r.isError };
  };
  const read = (rel: string) => fs.readFileSync(path.join(t.root, rel), 'utf8');

  beforeAll(async () => {
    session = new Session({ changed: () => {}, built: () => {} }, sageCore, () => {}, 60);
    await session.open({ path: t.root });
  }, 60_000);
  afterAll(async () => { await session.close(); t.cleanup(); });

  it('is a write tool over the eighteen leaf ops and nothing else', () => {
    expect(tool.writes).toBe(true);
    expect([...CLAUDE_EDIT_OPS].sort()).toEqual(['deleteCue', 'deleteElement', 'deleteSvgParts', 'groupElements', 'insertCue', 'insertElement', 'insertSvgElement',
      'pasteElement', 'reorderElement', 'setArrow', 'setAttr', 'setBuilds', 'setCue', 'setHold', 'setStyle', 'setSvgAttrs', 'setText', 'ungroupElement']);
  });

  const cases: { op: string; args: Record<string, unknown>; file: string; has?: string }[] = [
    { op: 'setText', args: { id: 't-g', html: 'How far <b>are</b> we?' }, file: 'scenes/line.html', has: 'How far <b>are</b> we?' },
    { op: 'setStyle', args: { id: 'c1-bench', style: { top: 870, opacity: 0.5 } }, file: 'scenes/line.html', has: 'top:870px' },
    { op: 'setAttr', args: { id: 'c1-eye', name: 'title', value: 'APR' }, file: 'scenes/line.html', has: 'title="APR"' },
    { op: 'deleteElement', args: { id: 'c1-bench' }, file: 'scenes/line.html' },
    { op: 'reorderElement', args: { id: 'tc-rr', to: 'front' }, file: 'scenes/tools.html' },
    { op: 'insertElement', args: { kind: 'box', root: 'c5', id: 'c5-note', box: { x: 100, y: 200, w: 300, h: 80 } }, file: 'scenes/tools.html', has: 'id="c5-note" data-a data-made="claude"' },
    { op: 'pasteElement', args: { id: 'pz', root: 'c5', html: '<div id="card"><p id="t">Hi</p></div>', dx: 20, dy: 20, made: 'app' }, file: 'scenes/tools.html', has: '<p id="pz-t">Hi</p>' },
    { op: 'setHold', args: { ref: 'line.title', hold: 5.5 }, file: 'talk.json', has: '"hold": 5.5' },
    { op: 'setBuilds', args: { ref: 'tools.d4c', builds: [{ sel: '#c5', effect: 'in', t: 0.5 }] }, file: 'talk.json', has: '"effect": "in"' },
    { op: 'setCue', args: { ref: 'tools.rr', key: EYE, set: { t: 0.6 } }, file: 'beats/tools.js', has: "B.in('#c5-eye', 0.6, { dur: 0.8, y: 14 })" },
    { op: 'deleteCue', args: { ref: 'tools.rr', key: TIN }, file: 'beats/tools.js' },
    { op: 'insertCue', args: { ref: 'tools.rr', cue: { method: 'in', sel: '#c5-eye', t: 1.5, dur: 0.5 } }, file: 'beats/tools.js', has: 'B.in("#c5-eye", 1.5, { dur: 0.5 });' },
    { op: 'setSvgAttrs', args: { id: 'nl1', attrs: { stroke: '#d93b2b', 'stroke-width': 4 } }, file: 'scenes/dfb.html', has: 'stroke="#d93b2b" stroke-width="4"' },
    { op: 'deleteSvgParts', args: { keys: ['need1>svg>rect:0', 'need1>svg>rect:2'] }, file: 'scenes/dfb.html' },
  ];

  it.each(cases)('$op writes as Claude and its inverse restores every byte', async ({ op, args, file, has }) => {
    const before = SOURCES(t.root);
    const r = await call(op, args);
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toContain(`Changed: ${file}`);
    const last = sent[sent.length - 1]!;
    expect(last.p.op).toBe(op);
    expect(read(file)).not.toBe(before[file]);
    if (has) expect(read(file)).toContain(has);
    await session.revert(last.r.inverse);
    expect(SOURCES(t.root)).toEqual(before);
  });

  it('names the beat a ref op changed, for the canvas to follow', async () => {
    const r = await call('setHold', { ref: 'line.title', hold: 4 });
    expect(r.text.split('\n')[0]).toBe('Applied setHold at beat line.title.');
    await session.revert(sent[sent.length - 1]!.r.inverse);
  });

  it('forces made to claude on insertElement and pasteElement', async () => {
    const before = SOURCES(t.root);
    await call('insertElement', { kind: 'box', root: 'c5', id: 'c5-app', box: { x: 1, y: 2, w: 3, h: 4 }, made: 'app' });
    expect(sent[sent.length - 1]!.p.args).toMatchObject({ made: 'claude' });
    expect(read('scenes/tools.html')).toMatch(/id="c5-app"[^>]*data-made="claude"/);
    await session.revert(sent[sent.length - 1]!.r.inverse);
    await call('pasteElement', { id: 'pq', root: 'c5', html: '<div data-made="app">x</div>', dx: 0, dy: 0 });
    expect(read('scenes/tools.html')).toMatch(/id="pq"[^>]*data-made="claude"/);
    await session.revert(sent[sent.length - 1]!.r.inverse);
    expect(SOURCES(t.root)).toEqual(before);
  });

  const NEEDS = { ids: ['need1', 'need2'], id: 'needs', box: { left: 420, top: 300, width: 920, height: 260 },
    children: { need1: { left: 0, top: 0 }, need2: { left: 760, top: 0 } } };

  it('groups #need1 and #need2 as Claude\'s, and ungroupElement reverts byte for byte', async () => {
    const before = SOURCES(t.root);
    const g = await call('groupElements', { ...NEEDS, made: 'app' });
    expect(g.isError, g.text).toBe(false);
    expect(sent[sent.length - 1]!.p.args).toMatchObject({ made: 'claude' });
    expect(read('scenes/dfb.html')).toMatch(/id="needs"[^>]*data-made="claude"/);
    const u = await call('ungroupElement', { id: 'needs', children: { need1: { left: 420, top: 300 }, need2: { left: 1180, top: 300 } } });
    expect(u.isError, u.text).toBe(false);
    expect(SOURCES(t.root)).toEqual(before);
  });

  it('brings the motion guard\'s refusal back to Claude as an error, writing nothing', async () => {
    const js = path.join(t.root, 'beats/dfb.js'), original = fs.readFileSync(js, 'utf8');
    fs.writeFileSync(js, original.replace("'#c4-h, #bugchip, #need1, #need2, #need3, #need4, #need5, #needlines'", "'#c4-h, #bugchip, #c4 > .needg, #needlines'"));
    try {
      const before = SOURCES(t.root), n = sent.length;
      const r = await call('groupElements', NEEDS);
      expect(r.isError).toBe(true);
      expect(r.text).toContain('motion-selection-changed');
      expect(sent.length).toBe(n);
      expect(SOURCES(t.root)).toEqual(before);
    } finally { fs.writeFileSync(js, original); }
  });

  it('forces data-made to claude on insertSvgElement, and its inverse restores every byte', async () => {
    const before = SOURCES(t.root);
    const r = await call('insertSvgElement', { parent: 'need1>svg', tag: 'rect', attrs: { id: 'need1-box', x: 10, y: 12, width: 40, height: 30, 'data-made': 'app' } });
    expect(r.isError, r.text).toBe(false);
    expect(read('scenes/dfb.html')).toMatch(/<rect id="need1-box"[^>]*data-made="claude"/);
    await session.revert(sent[sent.length - 1]!.r.inverse);
    expect(SOURCES(t.root)).toEqual(before);
  });

  it('refuses script, foreignObject, on* and javascript: SVG parts and attributes, writing nothing', async () => {
    const before = SOURCES(t.root), n = sent.length;
    const bad: [string, Record<string, unknown>][] = [
      ['insertSvgElement', { parent: 'need1>svg', tag: 'script', text: 'alert(1)' }],
      ['insertSvgElement', { parent: 'need1>svg', tag: 'foreignObject' }],
      ['insertSvgElement', { parent: 'need1>svg', tag: 'rect', attrs: { onload: 'alert(1)' } }],
      ['insertSvgElement', { parent: 'need1>svg', tag: 'g', attrs: { href: ' JavaScript:alert(1)' } }],
      ['setSvgAttrs', { id: 'nl1', attrs: { onload: 'alert(1)' } }],
      ['setSvgAttrs', { id: 'nl1', attrs: { 'xlink:href': 'javascript:alert(1)' } }],
      ['setSvgAttrs', { id: 'nl1', attrs: { 'data-made': 'app' } }],
    ];
    for (const [op, args] of bad) {
      const r = await call(op, args);
      expect(r.isError, JSON.stringify(args)).toBe(true);
      expect(r.text, JSON.stringify(args)).toContain('talk_edit refused');
    }
    for (const attrs of ['onload=alert(1)', ['x']]) {
      const r = await call('insertSvgElement', { parent: 'need1>svg', tag: 'rect', attrs });
      expect(r.isError, JSON.stringify(attrs)).toBe(true);
      expect(r.text, JSON.stringify(attrs)).toContain('args.attrs');
    }
    expect(sent.length).toBe(n);
    expect(SOURCES(t.root)).toEqual(before);
  });

  it('setArrow moves an inserted arrow and both revert exactly', async () => {
    const before = SOURCES(t.root);
    const ins = await call('insertElement', { kind: 'arrow', root: 'c5', id: 'c5-arrow', arrow: { from: { x: 200, y: 300 }, to: { x: 600, y: 300 } } });
    expect(ins.isError, ins.text).toBe(false);
    const inserted = SOURCES(t.root);
    const insert = sent[sent.length - 1]!.r;
    const mv = await call('setArrow', { id: 'c5-arrow', from: { x: 200, y: 300 }, to: { x: 480, y: 120 }, head: 'both', width: 4 });
    expect(mv.isError, mv.text).toBe(false);
    expect(read('scenes/tools.html')).toMatch(/id="c5-arrow"[^>]*data-head="both"/);
    await session.revert(sent[sent.length - 1]!.r.inverse);
    expect(SOURCES(t.root)).toEqual(inserted);
    await session.revert(insert.inverse);
    expect(SOURCES(t.root)).toEqual(before);
  });

  it('refuses ops outside the table and writes nothing', async () => {
    const before = SOURCES(t.root), n = sent.length;
    const preset = await call('setPreset', { id: 'fly', preset: null });
    expect(preset.isError).toBe(true);
    expect(preset.text).toContain('talk_preset_save');
    const stretch = await call('stretchBeat', { ref: 'line.title', factor: 2 });
    expect(stretch.isError).toBe(true);
    expect(stretch.text).toContain('beat tools');
    for (const op of ['insertBeat', 'setChapter', 'nope']) expect((await call(op, {})).isError).toBe(true);
    const bad = await call('setHold', { ref: 'line.title', hold: -1 });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain('params.args.hold');
    expect(sent.length).toBe(n);
    expect(SOURCES(t.root)).toEqual(before);
  });

  it('refuses setAttr onclick and href=javascript:', async () => {
    const before = SOURCES(t.root);
    const onclick = await call('setAttr', { id: 'c1-eye', name: 'onclick', value: 'alert(1)' });
    expect(onclick.isError).toBe(true);
    expect(onclick.text).toContain('unsafe-attr');
    const href = await call('setAttr', { id: 'c1-eye', name: 'href', value: ' javascript:alert(1)' });
    expect(href.isError).toBe(true);
    expect(href.text).toContain('unsafe-attr');
    expect(SOURCES(t.root)).toEqual(before);
  });

  it('refuses unsafe or unbalanced setText html and data-made writes, writing nothing', async () => {
    const before = SOURCES(t.root), n = sent.length;
    const bad: [string, Record<string, unknown>, string][] = [
      ['setText', { id: 't-g', html: '<img src=x onerror=alert(1)><script>alert(2)</script>' }, 'unsafe-html'],
      ['setText', { id: 't-g', html: '</div></div></div><div class="scene" id="evil">' }, 'unsafe-html'],
      ['setText', { id: 't-g', html: 'open <b>bold' }, 'unsafe-html'],
      ['setText', { id: 't-g', html: 'x <!-- eats the rest' }, 'unsafe-html'],
      ['setText', { id: 't-g', html: '<span data-made="app">x</span>' }, 'unsafe-attr'],
      ['setAttr', { id: 'c1-eye', name: 'data-made', value: 'app' }, 'unsafe-attr'],
      ['setAttr', { id: 'c1-eye', name: 'DATA-MADE', value: null }, 'unsafe-attr'],
    ];
    for (const [op, args, code] of bad) {
      const r = await call(op, args);
      expect(r.isError, JSON.stringify(args)).toBe(true);
      expect(r.text).toContain(code);
    }
    expect(sent.length).toBe(n);
    expect(SOURCES(t.root)).toEqual(before);
  });

  it('takes setText html with SVG self-closing children', async () => {
    const r = await call('setText', { id: 't-g', html: 'a<br><svg viewBox="0 0 4 4"><path d="M0 0L4 4"/></svg>' });
    expect(r.isError, r.text).toBe(false);
    await session.revert(sent[sent.length - 1]!.r.inverse);
  });

  describe('batch', () => {
    const style = (id: string, top: number) => ({ op: 'setStyle', args: { id, style: { top } } });
    const batch = (ops: unknown[]) => call('batch', { title: 'Tidy', ops });

    it('applies setStyle on two scenes plus setHold as one Claude edit that reverts byte-identically', async () => {
      const before = SOURCES(t.root), n = sent.length;
      const r = await batch([style('c1-bench', 870), style('c5', 40), { op: 'setHold', args: { ref: 'line.title', hold: 5.5 } }]);
      expect(r.isError, r.text).toBe(false);
      expect(sent.length).toBe(n + 1);
      expect(sent[n]!.p).toMatchObject({ op: 'batch', args: { title: 'Tidy' } });
      for (const f of ['scenes/line.html', 'scenes/tools.html', 'talk.json']) expect(r.text).toContain(f);
      expect(read('talk.json')).toContain('"hold": 5.5');
      await session.revert(sent[n]!.r.inverse);
      expect(SOURCES(t.root)).toEqual(before);
    });

    it('enforces the caps before any write', async () => {
      const before = SOURCES(t.root), n = sent.length;
      const many = await batch(Array.from({ length: 51 }, () => style('c1-bench', 870)));
      expect(many.isError).toBe(true);
      expect(many.text).toContain('50');
      const texts = await batch(Array.from({ length: 21 }, (_, i) => ({ op: 'setText', args: { id: 't-g', html: `v${i}` } })));
      expect(texts.isError).toBe(true);
      expect(texts.text).toContain('20');
      const groups = await batch(Array.from({ length: 21 }, () => ({ op: 'groupElements', args: NEEDS })));
      expect(groups.isError).toBe(true);
      expect(groups.text).toContain('not 21');
      for (const bad of [[], 'x', null]) expect((await call('batch', { title: 'Tidy', ops: bad })).isError).toBe(true);
      expect((await call('batch', { ops: [style('c1-bench', 1)] })).isError).toBe(true);
      expect(sent.length).toBe(n);
      expect(SOURCES(t.root)).toEqual(before);
    });

    it('accepts exactly the caps, counts the cue ops as recordings, and forces made to claude', async () => {
      const before = SOURCES(t.root), n = sent.length;
      const cue = (i: number) => ({ op: 'insertCue', args: { ref: 'tools.rr', cue: { method: 'in', sel: '#c5-eye', t: 1 + i / 10 } } });
      const cues = Array.from({ length: 20 }, (_, i) => cue(i));
      const full = await batch([...cues, ...Array.from({ length: 29 }, () => style('c5', 40)),
        { op: 'insertElement', args: { kind: 'box', root: 'c5', id: 'c5-b', box: { x: 1, y: 2, w: 3, h: 4 }, made: 'app' } }]);
      expect(full.isError, full.text).toBe(false);
      expect(sent.length).toBe(n + 1);
      expect((sent[n]!.p.args as { ops: EditParams[] }).ops[49]!.args).toMatchObject({ made: 'claude' });
      expect(read('scenes/tools.html')).toMatch(/id="c5-b"[^>]*data-made="claude"/);
      await session.revert(sent[n]!.r.inverse);
      expect(SOURCES(t.root)).toEqual(before);
      const over = await batch([...cues, cue(20)]);
      expect(over.isError).toBe(true);
      expect(over.text).toContain('not 21');
      expect(sent.length).toBe(n + 1);
    }, 120_000);

    it('keeps the title on the head line and names the beat only when every step shares it', async () => {
      const before = SOURCES(t.root), n = sent.length;
      const forged = await call('batch', { title: 'at beat line.title\nx', ops: [style('c1-bench', 1)] });
      const head = forged.text.split('\n')[0]!;
      expect(head).toBe('Applied batch "at beat line.title x".');
      expect(spineToolBeat(forged.text)).toBeUndefined();
      const hold = await batch([{ op: 'setHold', args: { ref: 'line.title', hold: 4 } }, { op: 'setHold', args: { ref: 'line.title', hold: 5 } }]);
      expect(hold.text.split('\n')[0]).toBe('Applied batch "Tidy" at beat line.title.');
      expect(spineToolBeat(hold.text)).toBe('line.title');
      for (const s of sent.slice(n).reverse()) await session.revert(s.r.inverse);
      expect(SOURCES(t.root)).toEqual(before);
    });

    it('refuses the whole batch when a sub-op is outside the table or unsafe', async () => {
      const before = SOURCES(t.root), n = sent.length;
      const subs: [unknown, string][] = [
        [{ op: 'setPreset', args: { id: 'fly', preset: null } }, 'talk_preset_save'],
        [{ op: 'stretchBeat', args: { ref: 'line.title', factor: 2 } }, 'beat tools'],
        [{ op: 'batch', args: { title: 'x', ops: [] } }, 'batch'],
        [{ op: 'setAttr', args: { id: 'c1-eye', name: 'data-made', value: 'app' } }, 'unsafe-attr'],
        [{ op: 'setHold', args: { ref: 'line.title', hold: -1 } }, 'ops[1].args.hold'],
        ['setStyle', 'step 2'],
      ];
      for (const [sub, says] of subs) {
        const r = await batch([style('c1-bench', 870), sub]);
        expect(r.isError, JSON.stringify(sub)).toBe(true);
        expect(r.text).toContain(says);
        expect(r.text).toMatch(/step 2|ops\[1\]/);
      }
      expect(sent.length).toBe(n);
      expect(SOURCES(t.root)).toEqual(before);
    });
  });

  it('reports a non-Error rejection by its text', async () => {
    const odd = talkTools({ ...ctx, edit: async () => { throw 'transport down'; } } as ToolContext).find((x) => x.name === 'talk_edit')!;
    const r = await odd.handler({ op: 'setHold', args: { ref: 'line.title', hold: 3 } });
    expect(r.content.map((c) => c.text).join('')).toBe('transport down');
  });
});
