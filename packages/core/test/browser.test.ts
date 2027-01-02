// Browser equivalence on the real fixture (read at test time, since the port is growing):
//  1. layout.ts + record.ts holds == the runtime's ?cplist and Talk.layout in Chrome.
//  2. talkc build == spikes/format/build.mjs: same ?cplist and byte-identical frames.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compileTalk, DEFAULT_ENGINE_DIR } from '../src/compile.ts';
import { formatCplist } from '../src/layout.ts';
import { loadTalk } from '../src/load.ts';
import { recordTalk, type Recording } from '../src/record.ts';
import { browserLayout, dumpDom, hasChrome, shoot } from './chrome.ts';
import { ISSTA, ISSTA_BUILD_OPACITY, ISSTA_BUILDS, REPO, withBuilds } from './helpers.ts';

const run = promisify(execFile);
let tmp = '', ours = '', spike = '', rec: Recording;

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'talkc-eq-'));
  // a snapshot of the fixture, so both compilers see the same files even mid-port
  const snap = path.join(tmp, 'issta26');
  fs.cpSync(ISSTA, snap, { recursive: true, filter: (s) => !s.startsWith(path.join(ISSTA, 'build')) });
  const r = compileTalk(snap, { outDir: path.join(tmp, 'talkc') });
  expect(r.ok).toBe(true);
  ours = r.outFile!;
  await run(process.execPath, [path.join(REPO, 'spikes/format/build.mjs'), snap]);
  spike = path.join(snap, 'build/index.html');
  rec = recordTalk(loadTalk(snap));
}, 120_000);
afterAll(() => { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

describe.skipIf(!hasChrome)('browser equivalence (fixtures/issta26)', () => {
  it('computed holds equal the browser ?cplist and Talk.layout', async () => {
    const b = await browserLayout(ours);
    expect(formatCplist(rec.layout)).toBe(b.cplist);
    expect(rec.layout.beats.length).toBe(b.layout.beats.length);
    rec.layout.beats.forEach((x, i) => {
      const y = b.layout.beats[i]!;
      expect([x.id, x.start, x.hold, x.at]).toEqual([y.id, y.start, y.hold, y.at]);
      expect(x.lastEnd).toBeCloseTo(y.lastEnd, 6); // recorder vs instrumented runtime
    });
    expect(rec.layout.duration).toBe(b.layout.duration);
    // the runtime's empty-selector diagnostics are a subset of the recorder's n = 0 calls
    const zero = new Set([...rec.beats.values()].flatMap((r) => r.calls.filter((c) => c.n === 0).map((c) => `${r.id} ${c.sel}`)));
    for (const d of b.layout.diagnostics.filter((d) => d.code === 'empty-selector')) expect(zero.has(`${d.beat} ${d.sel}`)).toBe(true);
    console.log(`[cplist] ${rec.layout.beats.length} holds identical; duration ${rec.layout.duration}`);
  }, 120_000);

  it('talkc build output matches build.mjs: cplist and 5 frames byte-for-byte', async () => {
    const [a, b] = await Promise.all([browserLayout(ours), browserLayout(spike)]);
    expect(a.cplist).toBe(b.cplist);
    const beats = rec.layout.beats, n = beats.length;
    const times = [beats[0]!.at, beats[Math.floor(n / 4)]!.at - 0.5, beats[Math.floor(n / 2)]!.at, beats[Math.floor((3 * n) / 4)]!.start + 0.37, beats[n - 1]!.at];
    // One pair at a time: 10 concurrent Chromes under virtual time occasionally rasterize a
    // frame differently (observed once, 1474 px, not reproducible). A mismatch is re-shot once
    // and the retry is logged, so a real difference still fails.
    const results: { t: number; same: boolean; diff: number; retried: boolean }[] = [];
    for (const [i, t] of times.entries()) {
      let retried = false;
      for (;;) {
        const [x, y] = await Promise.all([shoot(ours, t, path.join(tmp, `a${i}.png`)), shoot(spike, t, path.join(tmp, `b${i}.png`))]);
        const px = PNG.sync.read(x), py = PNG.sync.read(y);
        const r = { t, same: x.equals(y), diff: x.equals(y) ? 0 : pixelmatch(px.data, py.data, null, px.width, px.height, { threshold: 0 }), retried };
        if (r.same || retried) { results.push(r); break; }
        retried = true;
      }
    }
    console.log('[frames]', results.map((r) => `t=${r.t.toFixed(2)} ${r.same ? 'bytes-identical' : r.diff + 'px'}${r.retried ? ' (retried)' : ''}`).join(', '));
    for (const r of results) expect(r.same).toBe(true);
  }, 300_000);
});

// The engine alone: in() and show() with and without a target opacity (op).
const OP_PAGE = `<!doctype html><html><body><div class="film"><div class="stage">
<div id="a"></div><div id="b"></div><div id="c"></div><div id="d"></div></div></div>
<script src="${pathToFileURL(path.join(DEFAULT_ENGINE_DIR, 'talk.js')).href}"></script>
<script>
const T = new Talk({ duration: 3 });
T.in('#a', 0, { op: 0.5 }); T.in('#b', 0); T.show('#c', 0, { op: 0.5 }); T.show('#d', 0);
T.render(2);
const out = {};
for (const id of ['a', 'b', 'c', 'd']) {
  const el = document.getElementById(id);
  out[id] = { kf: el.getAnimations()[0].effect.getKeyframes().map(({ computedOffset, composite, easing, offset, ...k }) => k), end: getComputedStyle(el).opacity };
}
const pre = document.createElement('pre'); pre.id = 'op'; pre.textContent = JSON.stringify(out); document.body.appendChild(pre);
</script></body></html>`;

describe.skipIf(!hasChrome)('engine target opacity (op)', () => {
  it('in() and show() with op 0.5 end at 0.5; without op the keyframes are the old ones', async () => {
    const file = path.join(tmp, 'op.html');
    fs.writeFileSync(file, OP_PAGE);
    const m = /<pre id="op">([\s\S]*?)<\/pre>/.exec(await dumpDom(file));
    const r = JSON.parse(m![1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&')) as Record<string, { kf: Record<string, string>[]; end: string }>;
    expect(r.a!.end).toBe('0.5');
    expect(r.a!.kf.map((k) => k.opacity)).toEqual(['0', '0.5']);
    expect(r.c!.end).toBe('0.5');
    expect(r.c!.kf.map((k) => k.opacity)).toEqual(['0', '0.5']);
    expect(r.b!.end).toBe('1');
    expect(r.b!.kf).toEqual([
      { opacity: '0', transform: 'translate(0px, 40px) scale(1)', filter: 'blur(12px)' },
      { opacity: '1', transform: 'translate(0px, 0px) scale(1)', filter: 'blur(0px)' },
    ]);
    expect(r.d!.end).toBe('1');
    expect(r.d!.kf).toEqual([{ opacity: '0' }, { opacity: '1' }]);
  }, 60_000);
});

// Builds in the film: an issta26 copy with effect and fly-in steps in all three start modes.
interface Probe { sel: string; t: number }
/** The compiled page with a script after boot that renders each probe time and reads the opacity. */
const probePage = (html: string, probes: Probe[]) => html.replace('<script>Talk.boot();</script>', `<script>Talk.boot();
const probes = ${JSON.stringify(probes)};
const out = probes.map((p) => { T.render(p.t); return getComputedStyle(document.querySelector(p.sel)).opacity; });
const pre = document.createElement('pre'); pre.id = 'probe'; pre.textContent = JSON.stringify(out); document.body.appendChild(pre);
</script>`);

describe.skipIf(!hasChrome)('builds in the film (issta26 with builds)', () => {
  let dir = '', html = '', built: Recording;
  beforeAll(() => {
    dir = path.join(tmp, 'built');
    fs.cpSync(ISSTA, dir, { recursive: true, filter: (s) => !s.startsWith(path.join(ISSTA, 'build')) });
    withBuilds(dir);
    const r = compileTalk(dir, { outDir: path.join(tmp, 'built-out') });
    expect(r.ok).toBe(true);
    html = r.outFile!;
    built = recordTalk(loadTalk(dir));
  }, 120_000);

  it('Talk.layout lastEnds equal the recorder\'s for every beat', async () => {
    const b = await browserLayout(html);
    expect(b.layout.beats.length).toBe(built.layout.beats.length);
    built.layout.beats.forEach((x, i) => {
      const y = b.layout.beats[i]!;
      expect([x.id, x.start, x.hold, x.at]).toEqual([y.id, y.start, y.hold, y.at]);
      expect(Math.abs(x.lastEnd - y.lastEnd)).toBeLessThan(1e-6);
    });
    for (const id of Object.keys(ISSTA_BUILDS)) expect(built.beats.get(id)!.builds).toBe(ISSTA_BUILDS[id]!.length);
    expect(b.layout.diagnostics.filter((d) => d.beat === 'line.built')).toEqual([]);
  }, 120_000);

  it('each target is hidden before its entrance and at full (or its inline) opacity at the hold', async () => {
    const holds = new Map(built.layout.beats.map((x) => [x.id, x.at]));
    const probes = Object.entries(ISSTA_BUILDS).flatMap(([id, steps]) => steps.flatMap((step) => {
      const call = built.beats.get(id)!.calls.find((c) => c.origin === 'build' && c.sel === step.sel)!;
      return [{ sel: String(step.sel), t: call.start - 0.05 }, { sel: String(step.sel), t: holds.get(id)! }];
    }));
    const file = path.join(tmp, 'built-out', 'probe.html');
    fs.writeFileSync(file, probePage(fs.readFileSync(html, 'utf8'), probes));
    const m = /<pre id="probe">([\s\S]*?)<\/pre>/.exec(await dumpDom(file));
    const got = (JSON.parse(m![1]!.replace(/&quot;/g, '"')) as string[]).map(Number);
    const want = probes.map((p, i) => (i % 2 ? ISSTA_BUILD_OPACITY[p.sel] ?? 1 : 0));
    expect(got).toEqual(want);
  }, 120_000);
});

// A draw step on targets without getTotalLength (a div, a root <svg>) must not abort boot.
describe.skipIf(!hasChrome)('draw builds on non-path targets', () => {
  it('the film boots and its lastEnds equal the recorder\'s', async () => {
    const dir = path.join(tmp, 'draw');
    fs.cpSync(ISSTA, dir, { recursive: true, filter: (s) => !s.startsWith(path.join(ISSTA, 'build')) });
    withBuilds(dir);
    const scene = path.join(dir, 'scenes/line.html');
    fs.writeFileSync(scene, fs.readFileSync(scene, 'utf8') + '<svg class="x-arrow" id="db-svg"><path d="M0 0L90 90" stroke="#000"/></svg>\n');
    const file = path.join(dir, 'talk.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { chapters: { id: string; beats: { id: string; builds?: unknown[] }[] }[] };
    const draws = [{ sel: '#db-a', preset: 'draw-line', start: 'after' }, { sel: '#db-svg', preset: 'draw-line', t: 0 }, { sel: '#db-svg path', preset: 'draw-line', start: 'after' }];
    const chapters = raw.chapters.map((c) => ({ ...c, beats: c.beats.map((b) => (c.id === 'line' && b.id === 'built' ? { ...b, builds: [...(b.builds ?? []), ...draws] } : b)) }));
    fs.writeFileSync(file, JSON.stringify({ ...raw, chapters }));
    const r = compileTalk(dir, { outDir: path.join(tmp, 'draw-out') });
    expect(r.ok).toBe(true);
    const want = recordTalk(loadTalk(dir)).layout.beats;
    const got = (await browserLayout(r.outFile!)).layout.beats;
    expect(got.map((y) => y.id)).toEqual(want.map((x) => x.id));
    want.forEach((x, i) => expect(Math.abs(x.lastEnd - got[i]!.lastEnd)).toBeLessThan(1e-6));
  }, 120_000);
});

// LoweredCall.rel at runtime (A3.9): rotate adds to the inline rotate, scale multiplies the inline scale.
const relPreset = (id: string, kf: Record<string, unknown>[]) => ({ format: 'sage-preset/1', id, name: id, category: 'emphasis', description: id, dur: 1, calls: [{ fn: 'anim', dur: 'dur', ease: 'linear', kf }] });
const REL_PRESETS = {
  spin: relPreset('spin', [{ rotate: '0deg' }, { rotate: '360deg' }]),
  grow: relPreset('grow', [{ scale: 1 }, { scale: 1.5 }]),
  nudge: relPreset('nudge', [{ translate: '0px 0px' }, { translate: '20px 0px' }]),
  'grow-pct': relPreset('grow-pct', [{ scale: 1 }, { scale: '150%' }]),
  'spin-calc': relPreset('spin-calc', [{ rotate: '0deg' }, { rotate: 'calc(360deg * 2)' }]),
  'spin-up': relPreset('spin-up', [{ rotate: '+0DEG' }, { rotate: '+1TURN' }]),
};
const REL_TARGETS: Record<string, string> = {
  r: 'rotate:30deg', s: 'scale:2', n: '', m: 'rotate:30deg;scale:2', p: 'scale:2', c: 'rotate:30deg', u: 'rotate:30deg',
};
const REL_STEPS = [
  { sel: '#rel-r', preset: 'spin', start: 'after' },
  { sel: '#rel-s', preset: 'grow', start: 'with' },
  { sel: '#rel-n', preset: 'spin', start: 'with' },
  { sel: '#rel-m', preset: 'nudge', start: 'with' },
  { sel: '#rel-p', preset: 'grow-pct', start: 'with' },
  { sel: '#rel-c', preset: 'spin-calc', start: 'with' },
  { sel: '#rel-u', preset: 'spin-up', start: 'with' },
];
/** After boot: each target's build keyframes (rotate, scale, translate) and its rotate and scale at each probe time. */
const relPage = (html: string, times: number[]) => html.replace('<script>Talk.boot();</script>', `<script>Talk.boot();
const ids = ${JSON.stringify(Object.keys(REL_TARGETS))}, times = ${JSON.stringify(times)};
const pick = ({ rotate, scale, translate }) => Object.fromEntries(Object.entries({ rotate, scale, translate }).filter(([, v]) => v !== undefined));
const out = Object.fromEntries(ids.map((k) => {
  const el = document.getElementById('rel-' + k);
  const kf = el.getAnimations().map((a) => a.effect.getKeyframes().map(pick)).filter((f) => f.some((k) => Object.keys(k).length));
  return [k, { kf, at: times.map((t) => { T.render(t); const cs = getComputedStyle(el); return [cs.rotate, cs.scale]; }) }];
}));
const pre = document.createElement('pre'); pre.id = 'rel'; pre.textContent = JSON.stringify(out); document.body.appendChild(pre);
</script>`);

describe.skipIf(!hasChrome)('rel rotate and scale at runtime', () => {
  let html = '', built: Recording, dir = '';
  beforeAll(() => {
    dir = path.join(tmp, 'rel');
    fs.cpSync(ISSTA, dir, { recursive: true, filter: (s) => !s.startsWith(path.join(ISSTA, 'build')) });
    withBuilds(dir);
    const scene = path.join(dir, 'scenes/line.html');
    const targets = Object.entries(REL_TARGETS).map(([k, st]) => `<div id="rel-${k}"${st ? ` style="${st}"` : ''}>${k}</div>`).join('');
    fs.writeFileSync(scene, fs.readFileSync(scene, 'utf8') + `<div style="position:absolute;left:0;top:200px">${targets}</div>\n`);
    const file = path.join(dir, 'talk.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { chapters: { id: string; beats: { id: string; builds?: unknown[] }[] }[] };
    const chapters = raw.chapters.map((c) => ({ ...c, beats: c.beats.map((b) => (c.id === 'line' && b.id === 'built' ? { ...b, builds: [...(b.builds ?? []), ...REL_STEPS] } : b)) }));
    fs.writeFileSync(file, JSON.stringify({ ...raw, presets: REL_PRESETS, chapters }));
    const r = compileTalk(dir, { outDir: path.join(tmp, 'rel-out') });
    expect(r.ok).toBe(true);
    html = r.outFile!;
    built = recordTalk(loadTalk(dir));
  }, 120_000);

  const relRun = async () => {
    const call = built.beats.get('line.built')!.calls.find((c) => c.origin === 'build' && c.sel === '#rel-r')!;
    const file = path.join(tmp, 'rel-out', 'rel.html');
    fs.writeFileSync(file, relPage(fs.readFileSync(html, 'utf8'), [call.start, call.end]));
    const m = /<pre id="rel">([\s\S]*?)<\/pre>/.exec(await dumpDom(file));
    return JSON.parse(m![1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&')) as Record<string, { kf: Record<string, string>[][]; at: [string, string][] }>;
  };

  it('spin on an inline rotate:30deg starts at 30deg and ends at 390deg; grow on scale:2 ends at twice the preset value', async () => {
    const r = await relRun();
    expect(r.r!.kf).toEqual([[{ rotate: '30deg' }, { rotate: '390deg' }]]);
    expect(r.r!.at.map(([rot]) => rot)).toEqual(['30deg', '390deg']);
    expect(r.s!.kf).toEqual([[{ scale: '2' }, { scale: '3' }]]);
    expect(r.s!.at.map(([, sc]) => sc)).toEqual(['2', '3']);
  }, 120_000);

  it('parses percent scales, signs and upper-case units, and keeps a property absolute when one value does not parse', async () => {
    const r = await relRun();
    expect(r.p!.kf).toEqual([[{ scale: '2' }, { scale: '3' }]]);
    expect(r.p!.at.map(([, sc]) => sc)).toEqual(['2', '3']);
    expect(r.u!.kf).toEqual([[{ rotate: '30deg' }, { rotate: '390deg' }]]);
    expect(r.c!.kf[0]![0]).toEqual({ rotate: '0deg' });
    expect(r.c!.at[0]![0]).toBe('0deg');
  }, 120_000);

  it('calls without a static value or without rel keep the old keyframes', async () => {
    const r = await relRun();
    expect(r.n!.kf).toEqual([[{ rotate: '0deg' }, { rotate: '360deg' }]]);
    expect(r.m!.kf).toEqual([[{ translate: '0px' }, { translate: '20px' }]]);
    expect(r.m!.at).toEqual([['30deg', '2'], ['30deg', '2']]);
  }, 120_000);

  it('Talk.layout lastEnds still equal the recorder\'s', async () => {
    const b = await browserLayout(html);
    built.layout.beats.forEach((x, i) => {
      const y = b.layout.beats[i]!;
      expect([x.id, x.start, x.hold, x.at]).toEqual([y.id, y.start, y.hold, y.at]);
      expect(Math.abs(x.lastEnd - y.lastEnd)).toBeLessThan(1e-6);
    });
    expect(b.layout.diagnostics.filter((d) => d.beat === 'line.built')).toEqual([]);
  }, 120_000);
});
