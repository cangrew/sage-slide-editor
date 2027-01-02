import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { main } from '../src/cli.ts';
import { ISSTA } from './helpers.ts';

const io = () => { const o = { out: [] as string[], err: [] as string[] }; return { o, io: { out: (s: string) => o.out.push(s), err: (s: string) => o.err.push(s) } }; };

function tmpTalk(motion: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'talkc-cli-'));
  fs.mkdirSync(path.join(dir, 'scenes')); fs.mkdirSync(path.join(dir, 'beats'));
  fs.writeFileSync(path.join(dir, 'talk.json'), JSON.stringify({ format: 'sage-talk/1', title: 'T', chapters: [{ id: 'c', label: 'C', scene: 'scenes/c.html', beats: [{ id: 'a', label: 'A', notes: 'n', hold: 2 }] }] }, null, 2));
  fs.writeFileSync(path.join(dir, 'scenes/c.html'), '<div class="scene"><h1 id="h" data-a>x</h1></div>');
  fs.writeFileSync(path.join(dir, 'beats/c.js'), `Talk.beat('c.a', (B) => { ${motion} });`);
  return dir;
}

/** #p and #q with a straight connector #w from #p's right to #q's left, drawn for #q at left 400. */
const WIRED = (qx: number) => `<div class="scene" id="s"><h1 id="h" data-a>x</h1>
<div id="p" style="position:absolute;left:100px;top:100px;width:100px;height:100px"></div>
<div id="q" style="position:absolute;left:${qx}px;top:100px;width:100px;height:100px"></div>
<svg id="layer" style="position:absolute;left:0;top:0" width="1920" height="1080" viewBox="0 0 1920 1080"><path id="w" d="M 200 150 L 400 150" data-from="p" data-from-anchor="right" data-to="q" data-to-anchor="left" stroke="black"/></svg></div>`;

describe('talkc', () => {
  it('usage errors exit 2', () => {
    const a = io();
    expect(main([], a.io)).toBe(2);
    expect(main(['frobnicate', 'x'], a.io)).toBe(2);
    expect(main(['layout', 'x', '--nope'], a.io)).toBe(2);
    expect(main(['--help'], a.io)).toBe(0);
  });

  it('runs when started through a symlinked folder (talkc did nothing and exited 0)', () => {
    const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'talkc-link-'));
    try {
      fs.symlinkSync(src, path.join(dir, 'src'));
      const r = spawnSync(process.execPath, [path.join(dir, 'src/cli.ts'), '--help'], { encoding: 'utf8' });
      expect(r.status).toBe(0);
      expect(r.stdout + r.stderr).toContain('usage: talkc');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('layout prints the hold list like ?cplist', () => {
    const a = io();
    expect(main(['layout', ISSTA], a.io)).toBe(0);
    expect(a.o.out[0]!.split('\n')[0]).toBe('1 5.0 Title');
  });

  it('layout --json prints the layout object', () => {
    const a = io();
    expect(main(['layout', ISSTA, '--json'], a.io)).toBe(0);
    expect(JSON.parse(a.o.out[0]!).beats[0]).toMatchObject({ id: 'line.title', hold: 5 });
  });

  it('validate: exit 0 with warnings only, 1 with errors; human and --json output', () => {
    const ok = tmpTalk("B.in('#h', 0);"), bad = tmpTalk("B.in('#h', -1);");
    try {
      const a = io();
      expect(main(['validate', ok], a.io)).toBe(0);
      expect(a.o.out.at(-1)).toBe('0 errors, 0 warnings, 0 infos');
      const b = io();
      expect(main(['validate', bad], b.io)).toBe(1);
      expect(b.o.out[0]).toMatch(/^beats\/c\.js:1:\d+: error ghost-entrance: /);
      const c = io();
      expect(main(['validate', bad, '--json'], c.io)).toBe(1);
      expect(JSON.parse(c.o.out[0]!)).toMatchObject({ ok: false, diagnostics: [{ code: 'ghost-entrance', severity: 'error', file: 'beats/c.js', line: 1 }] });
    } finally { fs.rmSync(ok, { recursive: true }); fs.rmSync(bad, { recursive: true }); }
  });

  it('build writes build/index.html (exit 0) and fails on a syntax error (exit 1)', () => {
    const dir = tmpTalk("B.in('#h', 0);");
    try {
      const a = io();
      expect(main(['build', dir, '--out', path.join(dir, 'out')], a.io)).toBe(0);
      expect(fs.existsSync(path.join(dir, 'out/index.html'))).toBe(true);
      fs.writeFileSync(path.join(dir, 'beats/c.js'), 'Talk.beat(');
      const b = io();
      expect(main(['build', dir], b.io)).toBe(1);
      expect(b.o.err[0]).toMatch(/script-syntax/);
    } finally { fs.rmSync(dir, { recursive: true }); }
  });

  it('shoot: frames for holds, --times and --beats into build/shots, manifest, exit codes', async () => {
    const dir = tmpTalk("B.in('#h', 0);");
    try {
      const a = io();
      expect(await main(['shoot', dir], a.io)).toBe(0); // default: every hold
      expect(fs.readdirSync(path.join(dir, 'build/shots')).sort()).toEqual(['manifest.json', 't0002.000.png']);
      const out = path.join(dir, 'x'), b = io();
      expect(await main(['shoot', dir, '--times', '0.5,1', '--beats', 'c.a', '--around', '0.25', '--holds', '--out', out], b.io)).toBe(0);
      expect(b.o.out[0]).toMatch(/^shot 5 frames/);
      const m = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
      expect(m.frames.map((f: { t: number; kind: string }) => [f.t, f.kind])).toEqual([[0.5, 'time'], [1, 'time'], [1.75, 'before'], [2, 'hold'], [2.25, 'after']]);
      // an .html film is shot as is, next to itself by default
      const c = io();
      expect(await main(['shoot', path.join(dir, 'build/index.html'), '--times', '1'], c.io)).toBe(0);
      expect(fs.existsSync(path.join(dir, 'build/shots/t0001.000.png'))).toBe(true);
      const d = io();
      expect(await main(['shoot', dir, '--beats', 'c.nope'], d.io)).toBe(1);
      expect(d.o.err[0]).toMatch(/no beat "c\.nope"/);
      expect(await main(['shoot', dir, '--times', 'abc'], io().io)).toBe(2);
      expect(await main(['shoot', dir, '--around'], io().io)).toBe(2);
      expect(await main(['shoot', path.join(dir, 'missing')], io().io)).toBe(1);
      fs.writeFileSync(path.join(dir, 'beats/c.js'), 'Talk.beat(');
      expect(await main(['shoot', dir], io().io)).toBe(1);
    } finally { fs.rmSync(dir, { recursive: true }); }
  }, 60_000);

  it('theme applies a .talktheme: fonts into assets/fonts, blocks on top of theme.css, and the talk still builds', () => {
    const dir = tmpTalk("B.in('#h', 0, { dur: 1 });");
    const pkg = path.join(ISSTA, '../../skill/academic-talk-film/assets/themes/paper.talktheme');
    try {
      fs.writeFileSync(path.join(dir, 'theme.css'), '.mine { color: red; }\n');
      const a = io();
      expect(main(['theme', dir, pkg], a.io)).toBe(0);
      expect(a.o.out).toEqual(['applied Paper (paper) to theme.css; 8 font files in assets/fonts']);
      const css = fs.readFileSync(path.join(dir, 'theme.css'), 'utf8');
      expect(css.startsWith('/* sage-fonts:begin')).toBe(true);
      expect(css).toContain('--display: Fraunces');
      expect(css.endsWith('.mine { color: red; }\n')).toBe(true);
      expect(fs.readdirSync(path.join(dir, 'assets/fonts'))).toHaveLength(8);
      expect(main(['theme', dir, pkg], io().io)).toBe(0);
      expect(fs.readFileSync(path.join(dir, 'theme.css'), 'utf8')).toBe(css); // idempotent
      expect(main(['build', dir], io().io)).toBe(0);
      const bad = io();
      expect(main(['theme', dir, path.join(dir, 'nope.talktheme')], bad.io)).toBe(1);
      expect(bad.o.err[0]).toMatch(/^talkc: cannot read/);
      expect(main(['theme', dir], io().io)).toBe(2);
    } finally { fs.rmSync(dir, { recursive: true }); }
  });

  describe('reroute', () => {
    const scene = (dir: string) => fs.readFileSync(path.join(dir, 'scenes/c.html'), 'utf8');

    it('fixes the stale copy', async () => {
      const dir = tmpTalk("B.in('#h', 0);");
      try {
        fs.writeFileSync(path.join(dir, 'scenes/c.html'), WIRED(500));
        const a = io();
        expect(await main(['reroute', dir], a.io)).toBe(0);
        expect(a.o.out).toEqual(['rerouted #w in scenes/c.html', 'rerouted 1 connector']);
        expect(scene(dir)).toBe(WIRED(500).replace('L 400 150', 'L 500 150'));
        expect(await main(['reroute', dir, '--check'], io().io)).toBe(0);
      } finally { fs.rmSync(dir, { recursive: true }); }
    }, 60_000);

    it('--check exit codes: 1 and no write when a connector is stale, 0 when none is', async () => {
      const dir = tmpTalk("B.in('#h', 0);");
      try {
        fs.writeFileSync(path.join(dir, 'scenes/c.html'), WIRED(500));
        const a = io();
        expect(await main(['reroute', dir, '--check'], a.io)).toBe(1);
        expect(a.o.out).toEqual(['stale #w in scenes/c.html', '1 stale connector']);
        expect(scene(dir)).toBe(WIRED(500));
        fs.writeFileSync(path.join(dir, 'scenes/c.html'), WIRED(400));
        const b = io();
        expect(await main(['reroute', dir, '--check'], b.io)).toBe(0);
        expect(b.o.out).toEqual(['0 stale connectors']);
        expect(await main(['reroute', dir, 'extra'], io().io)).toBe(2);
      } finally { fs.rmSync(dir, { recursive: true }); }
    }, 60_000);

    it('refuses a talk with static errors and writes nothing', async () => {
      const dir = tmpTalk("B.in('#h', 0);");
      try {
        const spine = path.join(dir, 'talk.json'), layers = '<svg><path id="w" d="M 0 0 L 1 1"/></svg>';
        fs.writeFileSync(spine, JSON.stringify({ ...JSON.parse(fs.readFileSync(spine, 'utf8')), layers: 'layers.html' }));
        fs.writeFileSync(path.join(dir, 'layers.html'), layers);
        fs.writeFileSync(path.join(dir, 'scenes/c.html'), WIRED(500));
        const a = io();
        expect(await main(['reroute', dir], a.io)).toBe(1);
        expect(a.o.err.some((e) => e.includes('duplicate-element-id'))).toBe(true);
        expect(a.o.err.at(-1)).toBe('talkc: reroute skipped: fix the errors first');
        expect(fs.readFileSync(path.join(dir, 'layers.html'), 'utf8')).toBe(layers);
        expect(scene(dir)).toBe(WIRED(500));
      } finally { fs.rmSync(dir, { recursive: true }); }
    });

    it('moves a head with its connector, and names one it cannot move', async () => {
      const dir = tmpTalk("B.in('#h', 0);");
      try {
        const heads = '<path id="hd" data-head-of="w" d="M 400 150 L 390 145 L 390 155 Z"/><path data-head-of="w" data-head="from" d="M 200 150 L 210 145 L 210 155 Z"/>';
        fs.writeFileSync(path.join(dir, 'scenes/c.html'), WIRED(500).replace('</svg>', `${heads}</svg>`));
        const a = io();
        expect(await main(['reroute', dir], a.io)).toBe(1);
        expect(a.o.err).toEqual(['talkc: cannot reroute a head of #w: it has no id']);
        expect(scene(dir)).toContain('<path id="hd" data-head-of="w" d="M 500 150 L 490 155 L 490 145 Z"/>');
      } finally { fs.rmSync(dir, { recursive: true }); }
    }, 60_000);

    it('refuses a scene outside the talk folder and writes nothing', async () => {
      const dir = tmpTalk("B.in('#h', 0);"), victim = `${dir}-victim`;
      try {
        fs.mkdirSync(victim);
        fs.writeFileSync(path.join(victim, 'c.html'), WIRED(500));
        const spine = path.join(dir, 'talk.json'), t = JSON.parse(fs.readFileSync(spine, 'utf8'));
        fs.writeFileSync(spine, JSON.stringify({ ...t, chapters: [{ ...t.chapters[0], scene: `../${path.basename(victim)}/c.html` }] }));
        const a = io();
        expect(await main(['reroute', dir], a.io)).toBe(1);
        expect(a.o.err.at(-1)).toMatch(/^talkc: reroute failed: .*c\.html is not a source file of this talk$/);
        expect(fs.readFileSync(path.join(victim, 'c.html'), 'utf8')).toBe(WIRED(500));
      } finally { fs.rmSync(dir, { recursive: true }); fs.rmSync(victim, { recursive: true, force: true }); }
    }, 60_000);

    it('a no-op without connectors', async () => {
      const dir = tmpTalk("B.in('#h', 0);");
      try {
        const before = scene(dir), a = io();
        expect(await main(['reroute', dir], a.io)).toBe(0);
        expect(a.o.out).toEqual(['rerouted 0 connectors']);
        expect(scene(dir)).toBe(before);
      } finally { fs.rmSync(dir, { recursive: true }); }
    }, 60_000);
  });
});
