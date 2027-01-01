// Beat edits on talk.json + motion files. A model check: every operation's result parses to
// exactly what the same operation does to the plain object (key order included), keeps the
// file canonically formatted, and inverts byte-for-byte.
import fc from 'fast-check';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { deleteBeat, duplicateBeat, insertBeat, MAX_BUILD_STEPS, moveBeat, setBeatProps, setBuilds, setChapterProps, setHold, setNotes, setPreset, spineSources, type SpineSources } from '../src/edit-spine.ts';
import { loadTalk, loadTalkFrom, memoryHost, talkFiles } from '../src/load.ts';
import { applyToTexts, type Edit } from '../src/patch.ts';
import { recordTalk } from '../src/record.ts';
import { validateTalk } from '../src/validate.ts';
import { ISSTA } from './helpers.ts';

type Spine = { chapters: { id: string; beats: Record<string, unknown>[] }[] };
const fixture = () => { const t = loadTalk(ISSTA); return { t, texts: Object.fromEntries(talkFiles(t).map((f) => [f.path, f.text])) }; };

function roundTrip(texts: Record<string, string>, e: Edit) {
  const out = applyToTexts(texts, e.patches);
  const back = applyToTexts(out, e.inverse);
  for (const f of Object.keys(texts)) expect(back[f]).toBe(texts[f]);
  // every patch's bytes outside its range are untouched
  for (const p of e.patches) {
    const before = texts[p.file]!, after = out[p.file]!;
    if (e.patches.filter((q) => q.file === p.file).length === 1) {
      expect(after.slice(0, p.range[0])).toBe(before.slice(0, p.range[0]));
      expect(after.slice(p.range[0] + p.newText.length)).toBe(before.slice(p.range[1]));
    }
  }
  return out;
}

const canonical = (text: string) => JSON.stringify(JSON.parse(text), null, 2) + '\n';

describe('beat edits on the ISSTA fixture (model check, property)', () => {
  const { t, texts } = fixture();
  const src = spineSources(t);
  const model = JSON.parse(texts['talk.json']!) as Spine;
  const refs = model.chapters.flatMap((c) => c.beats.map((b, i) => ({ ch: c.id, id: b.id as string, i })));
  const chIds = model.chapters.map((c) => c.id);
  type Op = { name: string; run: (s: SpineSources) => Edit; apply: (m: Spine) => void };
  const ref = fc.constantFrom(...refs);
  const op: fc.Arbitrary<Op> = fc.oneof(
    fc.tuple(ref, fc.option(fc.double({ min: 0, max: 30, noNaN: true }).map((v) => +v.toFixed(3)), { nil: null })).map(([r, h]): Op => ({
      name: `setHold ${r.ch}.${r.id} ${h}`, run: (s) => setHold(s, `${r.ch}.${r.id}`, h),
      apply: (m) => { const b = m.chapters.find((c) => c.id === r.ch)!.beats[r.i]!; if (h === null) delete b.hold; else b.hold = h; },
    })),
    fc.tuple(ref, fc.option(fc.string({ maxLength: 20 }), { nil: null })).map(([r, n]): Op => ({
      name: `setNotes ${r.ch}.${r.id}`, run: (s) => setNotes(s, `${r.ch}.${r.id}`, n),
      apply: (m) => { const b = m.chapters.find((c) => c.id === r.ch)!.beats[r.i]!; if (n === null) delete b.notes; else b.notes = n; },
    })),
    fc.tuple(fc.constantFrom(...chIds), fc.nat(20)).map(([ch, k]): Op => ({
      name: `insertBeat ${ch} ${k}`, run: (s) => insertBeat(s, ch, k % (model.chapters.find((c) => c.id === ch)!.beats.length + 1), { id: 'zz-new', label: 'New "beat"', hold: 2 }),
      apply: (m) => { const bs = m.chapters.find((c) => c.id === ch)!.beats; bs.splice(k % (bs.length + 1), 0, { id: 'zz-new', label: 'New "beat"', hold: 2 }); },
    })),
    ref.map((r): Op => ({
      name: `deleteBeat ${r.ch}.${r.id}`, run: (s) => deleteBeat(s, `${r.ch}.${r.id}`),
      apply: (m) => { m.chapters.find((c) => c.id === r.ch)!.beats.splice(r.i, 1); },
    })),
    ref.map((r): Op => ({
      name: `duplicateBeat ${r.ch}.${r.id}`, run: (s) => duplicateBeat(s, `${r.ch}.${r.id}`, 'zz-copy'),
      apply: (m) => { const bs = m.chapters.find((c) => c.id === r.ch)!.beats; bs.splice(r.i + 1, 0, { ...bs[r.i]!, id: 'zz-copy' }); },
    })),
    fc.tuple(ref, fc.constantFrom(...chIds), fc.nat(20)).map(([r, to, k]): Op => ({
      name: `moveBeat ${r.ch}.${r.id} -> ${to}@${k}`,
      run: (s) => moveBeat(s, `${r.ch}.${r.id}`, to, k % (model.chapters.find((c) => c.id === to)!.beats.length + (to === r.ch ? 0 : 1))),
      apply: (m) => {
        const from = m.chapters.find((c) => c.id === r.ch)!.beats, [b] = from.splice(r.i, 1);
        const dst = m.chapters.find((c) => c.id === to)!.beats;
        dst.splice(k % (dst.length + (to === r.ch ? 1 : 1)), 0, b!);
      },
    })),
  );

  it('result == model, canonical formatting kept, inverse restores', () => {
    expect(canonical(texts['talk.json']!)).toBe(texts['talk.json']);
    fc.assert(fc.property(op, (o) => {
      const exp = structuredClone(model);
      let e: Edit;
      try { e = o.run(src); } catch (err) {
        // a cross-chapter move into a chapter that already has that beat id is refused
        expect((err as Error).message).toMatch(/exists/);
        return;
      }
      o.apply(exp);
      const out = roundTrip(texts, e);
      expect(JSON.stringify(JSON.parse(out['talk.json']!)), o.name).toBe(JSON.stringify(exp));
      expect(out['talk.json']).toBe(canonical(out['talk.json']!));
    }), { numRuns: 200 });
  });
});

describe('beat edits and motion files', () => {
  const { t, texts } = fixture();
  const src = spineSources(t);
  const reload = (files: Record<string, string>) => {
    const extra = fs.readdirSync(path.join(ISSTA, 'assets'), { recursive: true }).map((p) => path.posix.join('assets', String(p)));
    return loadTalkFrom(memoryHost(files, extra));
  };

  it('insertBeat adds a Talk.beat stub after the previous beat\'s registration', () => {
    const e = insertBeat(src, 'line', 1, { id: 'extra', label: 'Extra', notes: 'x' });
    const out = roundTrip(texts, e);
    const js = out['beats/line.js']!;
    expect(js.indexOf("Talk.beat('line.extra'")).toBeGreaterThan(js.indexOf("Talk.beat('line.title'"));
    expect(js.indexOf("Talk.beat('line.extra'")).toBeLessThan(js.indexOf("Talk.beat('line.fifteen'"));
    const r = recordTalk(reload(out));
    expect(r.beats.get('line.extra')).toMatchObject({ registered: true, lastEnd: 0 });
    expect(r.layout.beats.find((b) => b.id === 'line.extra')).toMatchObject({ auto: true, hold: 0.3 });
  });

  it('deleteBeat removes the spine entry and the registration; the talk still validates', () => {
    const out = roundTrip(texts, deleteBeat(src, 'phone.layout'));
    expect(out['beats/phone.js']).not.toContain("'phone.layout'");
    const ds = validateTalk(reload(out));
    expect(ds.filter((d) => d.code === 'beat-not-in-spine' || d.code === 'beat-no-motion' || d.code === 'script-syntax')).toEqual([]);
  });

  it('duplicateBeat copies the registration under the new id with identical motion', () => {
    const out = roundTrip(texts, duplicateBeat(src, 'line.title', 'title2', 'Title again'));
    const r = recordTalk(reload(out));
    expect(r.beats.get('line.title2')!.lastEnd).toBe(r.beats.get('line.title')!.lastEnd);
    expect(JSON.parse(out['talk.json']!).chapters[0].beats[1]).toMatchObject({ id: 'title2', label: 'Title again' });
  });

  it('moveBeat across chapters moves and renames the registration; its motion is unchanged', () => {
    const before = recordTalk(t).beats.get('line.never')!;
    const out = roundTrip(texts, moveBeat(src, 'line.never', 'phone', 0));
    expect(out['beats/line.js']).not.toContain("'line.never'");
    expect(out['beats/phone.js']).toContain("Talk.beat('phone.never'");
    const after = recordTalk(reload(out)).beats.get('phone.never')!;
    expect(after.lastEnd).toBe(before.lastEnd);
    expect(after.start).toBe(before.start); // first beat of the next chapter = same position
  });

  it('refuses bad input with stable codes', () => {
    expect(() => insertBeat(src, 'line', 0, { id: 'title', label: 'x' })).toThrow(/exists/);
    expect(() => insertBeat(src, 'nope', 0, { id: 'q', label: 'x' })).toThrow(/no chapter/);
    expect(() => setHold(src, 'line.nope', 1)).toThrow(/no beat/);
    expect(() => setHold(src, 'line.title', -1)).toThrow(/non-negative/);
    expect(() => moveBeat(src, 'line.title', 'line', 99)).toThrow(/out of range/);
  });
});

describe('beat edits on odd formatting', () => {
  const odd = `{"format":"sage-talk/1","title":"T",
    "chapters": [ { "id": "a", "label": "A",
        "beats": [{"id":"x","label":"X","hold":1}, {"id":"y","label":"Y"}] },
      {"id":"b","label":"B","beats":[]} ] }`;
  const src: SpineSources = { spine: { path: 'talk.json', text: odd } };
  const texts = { 'talk.json': odd };
  it('setHold on a single-line object keeps it single-line', () => {
    const out = roundTrip(texts, setHold(src, 'a.y', 2.5));
    expect(out['talk.json']).toContain('{"id":"y","label":"Y", "hold":2.5}');
    expect(roundTrip(texts, setHold(src, 'a.x', 3))['talk.json']).toContain('"hold":3}');
  });
  it('moveBeat between a single-line array and an empty one', () => {
    const out = roundTrip(texts, moveBeat(src, 'a.x', 'b', 0));
    expect(JSON.parse(out['talk.json']!).chapters.map((c: { beats: { id: string }[] }) => c.beats.map((b) => b.id))).toEqual([['y'], ['x']]);
    expect(out['talk.json']!.startsWith('{"format":"sage-talk/1","title":"T",\n    "chapters": [ { "id": "a", "label": "A",\n        "beats": [{"id":"y","label":"Y"}] }')).toBe(true);
  });
  it('setNotes removes and adds members without touching the rest', () => {
    const out = roundTrip(texts, setNotes(src, 'a.x', 'He said "hi" — ok'));
    expect(JSON.parse(out['talk.json']!).chapters[0].beats[0].notes).toBe('He said "hi" — ok');
  });
});

describe('setBeatProps and setChapterProps', () => {
  const odd = `{"format":"sage-talk/1","title":"T",
    "chapters": [ { "id": "a", "label": "A", "dark": true,
        "beats": [{"id":"x","label":"X","hold":1}, {"id":"y","label":"Y", "backup": true}] },
      {"id":"b","label":"B","beats":[]} ] }`;
  const src: SpineSources = { spine: { path: 'talk.json', text: odd } };
  const texts = { 'talk.json': odd };
  type Parsed = { chapters: (Record<string, unknown> & { beats: Record<string, unknown>[] })[] };
  const parsed = (t: Record<string, string>) => JSON.parse(t['talk.json']!) as Parsed;
  it('sets a label and adds a flag in one edit, inverse restores', () => {
    const out = roundTrip(texts, setBeatProps(src, 'a.x', { label: 'Ex "1"', backup: true }));
    expect(parsed(out).chapters[0]!.beats[0]).toEqual({ id: 'x', label: 'Ex "1"', hold: 1, backup: true });
    expect(out['talk.json']).toContain('{"id":"x","label":"Ex \\"1\\"","hold":1, "backup":true}');
  });
  it('removes a flag with null and leaves the rest of the object alone', () => {
    const out = roundTrip(texts, setBeatProps(src, 'a.y', { backup: null }));
    expect(out['talk.json']).toContain('{"id":"y","label":"Y"}');
  });
  it('sets chapter label, dark and private', () => {
    const out = roundTrip(texts, setChapterProps(src, 'a', { label: 'Alpha', dark: null, private: true }));
    const ch = parsed(out).chapters[0]!;
    expect([ch.label, ch.dark, ch.private]).toEqual(['Alpha', undefined, true]);
    expect(roundTrip(texts, setChapterProps(src, 'b', { dark: true }))['talk.json']).toContain('{"id":"b","label":"B","beats":[], "dark":true}');
  });
  it('no-op edits are empty; bad input has stable codes', () => {
    expect(setBeatProps(src, 'a.x', { label: 'X' }).patches).toEqual([]);
    expect(() => setBeatProps(src, 'a.x', { hold: 2 } as never)).toThrow(expect.objectContaining({ code: 'bad-prop' }));
    expect(() => setBeatProps(src, 'a.x', { backup: 'yes' } as never)).toThrow(expect.objectContaining({ code: 'bad-value' }));
    expect(() => setChapterProps(src, 'zz', { dark: true })).toThrow(expect.objectContaining({ code: 'no-chapter' }));
    expect(() => setBeatProps(src, 'a.zz', { dark: true })).toThrow(expect.objectContaining({ code: 'no-beat' }));
  });
  it('round trips on the ISSTA fixture', () => {
    const { t, texts: tx } = fixture();
    const s = spineSources(t);
    roundTrip(tx, setBeatProps(s, 'line.title', { label: 'Opening', dark: true }));
    roundTrip(tx, setChapterProps(s, 'line', { label: 'The line, renamed', private: true }));
  });
});

describe('setPreset (talk.json presets section)', () => {
  const bare = '{\n  "format": "sage-talk/1",\n  "title": "T",\n  "chapters": []\n}\n';
  const srcOf = (text: string): SpineSources => ({ spine: { path: 'talk.json', text } });
  const presetDoc = (id: string, kf: Record<string, unknown>[]) =>
    ({ format: 'sage-preset/1', id, name: id, category: 'entrance', dur: 0.5, calls: [{ fn: 'anim', dur: 0.5, kf }] });
  const fly = presetDoc('fly', [{ opacity: 0 }, { opacity: 1 }]);
  const spin = presetDoc('spin', [{ rotate: '0deg' }, { rotate: '90deg' }]);
  const presetsOf = (t: Record<string, string>) => JSON.parse(t['talk.json']!).presets as Record<string, unknown> | undefined;
  it('adds the presets object to a talk without one, then a second member', () => {
    const texts = { 'talk.json': bare };
    const out = roundTrip(texts, setPreset(srcOf(bare), 'fly', fly));
    expect(presetsOf(out)).toEqual({ fly });
    expect(out['talk.json']).toBe(canonical(out['talk.json']!));
    const two = roundTrip(out, setPreset(srcOf(out['talk.json']!), 'spin', spin));
    expect(Object.keys(presetsOf(two)!)).toEqual(['fly', 'spin']);
  });
  it('replaces a preset in place and removes the last one with its presets object', () => {
    const one = applyToTexts({ 'talk.json': bare }, setPreset(srcOf(bare), 'fly', fly).patches);
    const moved = presetDoc('fly', [{ opacity: 0 }, { opacity: 0.5 }]);
    const out = roundTrip(one, setPreset(srcOf(one['talk.json']!), 'fly', moved));
    expect(presetsOf(out)).toEqual({ fly: moved });
    const gone = roundTrip(one, setPreset(srcOf(one['talk.json']!), 'fly', null));
    expect(gone['talk.json']).toBe(bare);
  });
  it('removing one of two keeps the presets object; removing an absent one is a no-op', () => {
    const one = applyToTexts({ 'talk.json': bare }, setPreset(srcOf(bare), 'fly', fly).patches);
    const two = applyToTexts(one, setPreset(srcOf(one['talk.json']!), 'spin', spin).patches);
    const out = roundTrip(two, setPreset(srcOf(two['talk.json']!), 'fly', null));
    expect(presetsOf(out)).toEqual({ spin });
    expect(setPreset(srcOf(bare), 'fly', null).patches).toEqual([]);
    expect(setPreset(srcOf(one['talk.json']!), 'spin', null).patches).toEqual([]);
  });
  it('refuses a non-slug id, an invalid doc, a mismatched doc id and a non-object presets member', () => {
    const src = srcOf(bare);
    expect(() => setPreset(src, 'Fly In', fly)).toThrow(expect.objectContaining({ code: 'bad-preset-id' }));
    expect(() => setPreset(src, '__proto__', fly)).toThrow(expect.objectContaining({ code: 'bad-preset-id' }));
    const [call] = fly.calls;
    const bad = [
      [], 'fly', 3, { ...fly, format: undefined }, { ...fly, name: '' }, { ...fly, category: 'wobble' }, { ...fly, dur: 0 },
      { ...fly, calls: 'x' }, { ...fly, calls: [] }, { ...fly, code: 'x()' }, { ...fly, lib: 'gsap' }, { ...fly, extra: 1 },
      { ...fly, calls: [{ fn: 'anim', kf: call!.kf }] }, { ...fly, calls: [{ ...call, fn: 'eval' }] }, { ...fly, calls: [{ ...call, kf: [] }] },
      { ...fly, calls: [{ ...call, kf: [{ filter: 'url(http://x)' }] }] }, { ...fly, calls: [{ ...call, ease: 'javascript:alert(1)' }] },
    ];
    for (const doc of bad) {
      expect(() => setPreset(src, 'fly', doc as never)).toThrow(expect.objectContaining({ code: 'bad-preset' }));
    }
    expect(() => setPreset(src, 'fly', spin)).toThrow(expect.objectContaining({ code: 'bad-preset' }));
    const garbage = bare.replace('"chapters": []', '"chapters": [],\n  "presets": []');
    expect(() => setPreset(srcOf(garbage), 'fly', fly)).toThrow(expect.objectContaining({ code: 'bad-presets' }));
  });
  it('refuses unsafe keys, unsafe params, bad made, non-finite numbers and over-limit presets', () => {
    const src = srcOf(bare);
    const [call] = fly.calls;
    let deep: unknown = 1;
    for (let i = 0; i < 20000; i++) deep = [deep];
    const bad = [
      { ...fly, calls: [{ ...call, kf: [{ 'opacity:0;background:url(http://e/x)': 1 }, { opacity: 1 }] }] },
      { ...fly, calls: [{ ...call, kf: [{ '</style><script>alert(1)</script>': 1 }] }] },
      { ...fly, calls: [{ ...call, kf: [{ Opacity: 1 }] }] },
      { ...fly, params: { c: { default: 'url(http://evil)' } } }, { ...fly, params: { 'a;b': { default: 1 } } },
      { ...fly, made: 'evil' }, { ...fly, description: { a: 1 } },
      { ...fly, dur: Infinity }, { ...fly, dur: 61 }, { ...fly, calls: [{ ...call, kf: [{ opacity: NaN }] }] },
      { ...fly, calls: [{ ...call, dur: { a: 1 } }] }, { ...fly, calls: [{ ...call, dur: null }] }, { ...fly, calls: [{ ...call, dur: Infinity }] },
      { ...fly, calls: [{ ...call, kf: [{ opacity: deep }, { opacity: 1 }] }] },
      { ...fly, calls: Array.from({ length: 9 }, () => call) },
      { ...fly, calls: [{ ...call, kf: Array.from({ length: 33 }, () => ({ opacity: 1 })) }] },
      { ...fly, params: { p: { default: 'x'.repeat(70000) } } },
    ];
    for (const doc of bad) {
      expect(() => setPreset(src, 'fly', doc as never)).toThrow(expect.objectContaining({ code: 'bad-preset' }));
    }
    expect(() => setPreset(src, 'a'.repeat(100000), fly)).toThrow(expect.objectContaining({ code: 'bad-preset-id' }));
    const ok = { ...fly, made: 'claude', description: 'Fly in', params: { d: { default: 0.5 } }, calls: [{ ...call, dur: 'd * 2' }] };
    expect(setPreset(src, 'fly', ok).patches).toHaveLength(1);
  });
  it('refuses duplicate presets members and duplicate preset ids', () => {
    const twoRoots = '{\n  "presets": {},\n  "presets": {},\n  "chapters": []\n}\n';
    expect(() => setPreset(srcOf(twoRoots), 'fly', fly)).toThrow(expect.objectContaining({ code: 'bad-presets' }));
    const twoIds = '{\n  "presets": { "fly": { "a": 1 }, "fly": { "b": 2 } },\n  "chapters": []\n}\n';
    expect(() => setPreset(srcOf(twoIds), 'fly', null)).toThrow(expect.objectContaining({ code: 'bad-presets' }));
    expect(() => setPreset(srcOf(twoIds), 'fly', fly)).toThrow(expect.objectContaining({ code: 'bad-presets' }));
  });
});

describe('setBuilds', () => {
  const steps = [{ sel: '#a', effect: 'in', t: 0.5, dur: 0.3 }, { sel: '#b', preset: 'rise', t: 1 }];
  type Beat = Record<string, unknown>;
  const d4c = (t: Record<string, string>) => (JSON.parse(t['talk.json']!) as Spine).chapters.find((c) => c.id === 'tools')!.beats.find((b) => b.id === 'd4c')!;

  it('adds builds to tools.d4c as the last member, canonically indented, and reverts exactly', () => {
    const { t, texts } = fixture();
    const out = roundTrip(texts, setBuilds(spineSources(t), 'tools.d4c', steps));
    expect(Object.keys(d4c(out))).toEqual(['id', 'label', 'notes', 'hold', 'builds']);
    expect(d4c(out).builds).toEqual(steps);
    expect(out['talk.json']).toBe(canonical(out['talk.json']!));
  });

  it('replaces builds in place (key order kept) and null removes the member', () => {
    const { t, texts } = fixture();
    const added = applyToTexts(texts, setBuilds(spineSources(t), 'tools.d4c', steps).patches);
    const src2: SpineSources = { spine: { path: 'talk.json', text: added['talk.json']! } };
    const moved = roundTrip(added, setNotes(src2, 'tools.d4c', null));
    const src3: SpineSources = { spine: { path: 'talk.json', text: moved['talk.json']! } };
    const withHold = roundTrip(moved, setHold(src3, 'tools.d4c', 7));
    const src4: SpineSources = { spine: { path: 'talk.json', text: withHold['talk.json']! } };
    const replaced = roundTrip(withHold, setBuilds(src4, 'tools.d4c', [{ sel: '#c', effect: 'show', t: 2 }]));
    expect(Object.keys(d4c(replaced) as Beat)).toEqual(['id', 'label', 'hold', 'builds']);
    expect(d4c(replaced).builds).toEqual([{ sel: '#c', effect: 'show', t: 2 }]);
    expect(replaced['talk.json']).toBe(canonical(replaced['talk.json']!));
    const removed = roundTrip(added, setBuilds(src2, 'tools.d4c', null));
    expect(removed['talk.json']).toBe(texts['talk.json']);
  });

  it('null on a beat without builds is an empty edit', () => {
    const { t } = fixture();
    expect(setBuilds(spineSources(t), 'tools.d4c', null).patches).toEqual([]);
  });

  it('edits a public-block beat and keeps a single-line beat on one line', () => {
    const text = `{"format":"sage-talk/1","title":"T","chapters":[],
  "public": {"label":"End","beats":[{"id":"end","label":"Paper"}]}}`;
    const texts = { 'talk.json': text };
    const src: SpineSources = { spine: { path: 'talk.json', text } };
    const out = roundTrip(texts, setBuilds(src, 'public.end', [{ sel: '#q', effect: 'in', t: 0 }]));
    expect(out['talk.json']).toBe(text.replace('"label":"Paper"}', '"label":"Paper", "builds":[{"sel":"#q","effect":"in","t":0}]}'));
    const back = roundTrip(out, setBuilds({ spine: { path: 'talk.json', text: out['talk.json']! } }, 'public.end', null));
    expect(back['talk.json']).toBe(text);
  });

  it('replaces builds in a minified file without adding line breaks', () => {
    const text = '{"chapters":[{"id":"c","beats":[{"id":"b","builds":[{"sel":"#a","effect":"in","t":0}],"label":"x"}]}]}';
    const out = roundTrip({ 'talk.json': text }, setBuilds({ spine: { path: 'talk.json', text } }, 'c.b', [{ sel: '#z', effect: 'out', t: 1 }]));
    expect(out['talk.json']).toBe(text.replace('[{"sel":"#a","effect":"in","t":0}]', '[{"sel":"#z","effect":"out","t":1}]'));
  });

  it('writes CRLF line endings into a CRLF talk.json and reverts exactly', () => {
    const lf = '{\n  "chapters": [\n    {\n      "id": "c",\n      "beats": [\n        {\n          "id": "b",\n          "label": "x"\n        }\n      ]\n    }\n  ]\n}\n';
    const text = lf.replace(/\n/g, '\r\n');
    const out = roundTrip({ 'talk.json': text }, setBuilds({ spine: { path: 'talk.json', text } }, 'c.b', steps));
    expect(out['talk.json']!.replace(/\r\n/g, '')).not.toContain('\n');
    const lfOut = applyToTexts({ 'talk.json': lf }, setBuilds({ spine: { path: 'talk.json', text: lf } }, 'c.b', steps).patches);
    expect(out['talk.json']).toBe(lfOut['talk.json']!.replace(/\n/g, '\r\n'));
  });

  it('refuses a beat with duplicate builds keys', () => {
    const text = '{"chapters":[{"id":"c","beats":[{"id":"b","label":"x","builds":[],"builds":[{"sel":"#a","effect":"in","t":0}]}]}]}';
    const src: SpineSources = { spine: { path: 'talk.json', text } };
    expect(() => setBuilds(src, 'c.b', null)).toThrow(expect.objectContaining({ code: 'duplicate-key' }));
    expect(() => setBuilds(src, 'c.b', steps)).toThrow(expect.objectContaining({ code: 'duplicate-key' }));
  });

  it('refuses builds that JSON cannot write back as plain step objects', () => {
    const { t } = fixture();
    const src = spineSources(t);
    const cyclic: Record<string, unknown> = { sel: '#a', effect: 'in', t: 0 };
    cyclic.self = cyclic;
    const bad: unknown[] = [
      [, ], new Array(3), [new Date(0)], [{ toJSON: () => 'evil' }], [new Map()],
      [{ sel: '#a', effect: 'in', t: NaN }], [{ sel: '#a', effect: 'in', t: 0, dur: Infinity }],
      [{ sel: '#a', effect: 'in', t: 1n }], [cyclic], [{ sel: '#a', effect: 'in', t: 0, extra: [undefined] }],
      Array.from({ length: MAX_BUILD_STEPS + 1 }, () => ({ sel: '#a', effect: 'in', t: 0 })),
    ];
    for (const b of bad) expect(() => setBuilds(src, 'tools.d4c', b as never)).toThrow(expect.objectContaining({ code: 'bad-builds' }));
  });

  it('refuses a builds value that is not an array of objects', () => {
    const { t } = fixture();
    const src = spineSources(t);
    expect(() => setBuilds(src, 'tools.d4c', {} as never)).toThrow(expect.objectContaining({ code: 'bad-builds' }));
    expect(() => setBuilds(src, 'tools.d4c', [1] as never)).toThrow(expect.objectContaining({ code: 'bad-builds' }));
    expect(() => setBuilds(src, 'tools.nope', [])).toThrow(expect.objectContaining({ code: 'no-beat' }));
  });
});
