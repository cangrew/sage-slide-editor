// talk_compose (F5.11, F5.13, F5.14): Claude's insert, delete, duplicate, connect and arrowToConnector intents run the GUI's compose
// in process with made 'claude', then talk.edit as Claude; an image comes from assets/ or is copied in.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { loadTalk, validateRendered } from '@sage/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { composeAt } from '../src/build/compose.ts';
import { addAsset } from '../src/build/assets.ts';
import type { FrameRenderer } from '../src/claude/frames.ts';
import { talkTools, type ToolContext } from '../src/claude/tools.ts';
import { applyEdit } from '../src/edit.ts';
import type { EditParams, EditResult } from '../src/protocol.ts';
import { tempTalk } from './helpers.ts';

const noFrames: FrameRenderer = { render: async () => ({ errors: [] }), close: async () => {} };
const fail = async (): Promise<never> => { throw new Error('not used'); };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

let cleanups: (() => void)[] = [];
afterEach(() => { cleanups.forEach((c) => c()); cleanups = []; vi.restoreAllMocks(); });

function talk() {
  const t = tempTalk();
  cleanups.push(t.cleanup);
  return t.root;
}

const edited = (root: string) => async (p: EditParams): Promise<EditResult> => ({ ...applyEdit(root, null, p, 'claude'), ok: true, diagnostics: [] });

function composeTool(root: string, dirs: string[] = []) {
  const host = {
    root, kind: 'beatFormat' as const,
    computedEdit: async (_m: string, _f: readonly string[], _make: unknown, bins: readonly { rel: string; content: Buffer }[] = []) => {
      for (const b of bins) { fs.mkdirSync(path.dirname(path.join(root, b.rel)), { recursive: true }); fs.writeFileSync(path.join(root, b.rel), b.content); }
      return { inverse: { patches: [], digests: {} }, changed: bins.map((b) => b.rel), ok: true, diagnostics: [] } as EditResult;
    },
  };
  const ctx: ToolContext = {
    talkRoot: root, layout: fail, build: fail, materials: () => ({ dirs, entries: [], diagnostics: [] }),
    app: { state: fail, goto: fail }, frames: noFrames, edit: edited(root), addAsset: (p) => addAsset(host, p, 'claude'),
  };
  const tool = talkTools(ctx).find((t) => t.name === 'talk_compose')!;
  return async (args: Record<string, unknown>) => {
    const r = await tool.handler(args);
    return { text: r.content.map((c) => c.text).join('\n'), isError: !!r.isError };
  };
}

const read = (root: string, f: string) => fs.readFileSync(path.join(root, f), 'utf8');

describe('talk_compose', () => {
  it('duplicate bytes equal the GUI composite apart from data-made', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const mine = talk(), gui = talk();
    const r = await composeTool(mine)({ intent: 'duplicate', ids: ['c5-eye'] });
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toContain('#c5-x-box-0000');
    const composed = composeAt(gui, { intent: 'duplicate', ids: ['c5-eye'] });
    applyEdit(gui, null, composed.op as EditParams);
    for (const f of ['scenes/tools.html', 'talk.json']) {
      expect(read(mine, f).replaceAll('data-made="claude"', 'data-made="app"'), f).toBe(read(gui, f));
    }
    expect(read(mine, 'scenes/tools.html')).toContain('data-made="claude"');
  });

  it('inserts and deletes through compose, reporting the ids and the beat', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const root = talk(), run = composeTool(root);
    const ins = await run({ intent: 'insert', kind: 'text', beat: 'tools.d4c', text: 'Hi' });
    expect(ins.text.split('\n')[0]).toBe('Inserted #c5-x-text-0000 at beat tools.d4c.');
    const del = await run({ intent: 'delete', ids: ['c5-x-text-0000'] });
    expect(del.isError, del.text).toBe(false);
    expect(read(root, 'scenes/tools.html')).not.toContain('c5-x-text-0000');
  });

  it('an image from materials is copied; a path outside readRoots and a symlink escape are refused', async () => {
    const root = talk(), mats = path.join(path.dirname(root), 'paper'), out = path.join(path.dirname(root), 'elsewhere');
    fs.mkdirSync(mats); fs.mkdirSync(out);
    fs.writeFileSync(path.join(mats, 'fig.png'), PNG);
    fs.writeFileSync(path.join(out, 'secret.png'), PNG);
    fs.symlinkSync(path.join(out, 'secret.png'), path.join(mats, 'link.png'));
    const run = composeTool(root, [mats]);
    const ok = await run({ intent: 'insert', kind: 'image', beat: 'tools.d4c', from: path.join(mats, 'fig.png') });
    expect(ok.isError, ok.text).toBe(false);
    const copied = fs.readdirSync(path.join(root, 'assets')).find((f) => f.startsWith('fig-'));
    expect(copied).toBeDefined();
    expect(read(root, 'scenes/tools.html')).toContain(`assets/${copied}`);
    for (const from of [path.join(out, 'secret.png'), path.join(mats, 'link.png')]) {
      const r = await run({ intent: 'insert', kind: 'image', beat: 'tools.d4c', from });
      expect(r, from).toEqual({ isError: true, text: expect.stringContaining('outside the talk and its materials') });
    }
    const bad = await run({ intent: 'insert', kind: 'image', beat: 'tools.d4c', src: '../elsewhere/secret.png' });
    expect(bad).toEqual({ isError: true, text: expect.stringContaining('an existing assets/ file') });
  });

  it('refuses a from that is not a regular file, and an assets/ folder linked out of the talk', async () => {
    const root = talk(), mats = path.join(path.dirname(root), 'paper'), out = path.join(path.dirname(root), 'elsewhere');
    fs.mkdirSync(path.join(root, 'figs')); fs.mkdirSync(out);
    execFileSync('mkfifo', [path.join(root, 'p.png')]);
    fs.writeFileSync(path.join(out, 'secret.png'), PNG);
    const run = composeTool(root, [mats]);
    for (const from of ['figs', 'p.png']) {
      expect(await run({ intent: 'insert', kind: 'image', beat: 'tools.d4c', from }), from).toEqual({ isError: true, text: 'from: expected a regular image file' });
    }
    const gone = await run({ intent: 'insert', kind: 'image', beat: 'tools.d4c', from: path.join(out, 'secret.png') });
    expect(gone).toEqual({ isError: true, text: expect.stringContaining('outside the talk and its materials') });
    fs.rmSync(path.join(root, 'assets'), { recursive: true, force: true });
    fs.symlinkSync(out, path.join(root, 'assets'));
    const r = await run({ intent: 'insert', kind: 'image', beat: 'tools.d4c', src: 'assets/secret.png' });
    expect(r).toEqual({ isError: true, text: expect.stringContaining('an existing assets/ file') });
  });

  it('a refused image insert with from copies nothing', async () => {
    const root = talk(), mats = path.join(path.dirname(root), 'paper');
    fs.mkdirSync(mats);
    fs.writeFileSync(path.join(mats, 'fig.png'), PNG);
    const before = fs.existsSync(path.join(root, 'assets')) ? fs.readdirSync(path.join(root, 'assets')) : [];
    const r = await composeTool(root, [mats])({ intent: 'insert', kind: 'image', beat: 'nope.x', from: path.join(mats, 'fig.png') });
    expect(r.isError, r.text).toBe(true);
    expect(fs.existsSync(path.join(root, 'assets')) ? fs.readdirSync(path.join(root, 'assets')) : []).toEqual(before);
  });

  it('an unknown intent is refused', async () => {
    const root = talk(), before = read(root, 'scenes/tools.html');
    for (const intent of ['id', 'move', undefined]) {
      const r = await composeTool(root)({ intent, root: 'c5', kind: 'box' });
      expect(r).toEqual({ isError: true, text: expect.stringMatching(/^intent: expected insert, delete, duplicate, connect or arrowToConnector/) });
    }
    expect(read(root, 'scenes/tools.html')).toBe(before);
  });
});

describe('talk_compose connect', () => {
  const ends = { beat: 'dfb.needs', root: 'c4', from: 'c4-eye', to: 'bugchip' };
  const guiConnect = (root: string, d: string) => composeAt(root, { intent: 'connect', ...ends, anchors: { from: 'auto', to: 'auto' }, d, heads: ['to'] });
  const pointsOf = (d: string) => {
    const n = (d.match(/-?[\d.]+/g) ?? []).map(Number);
    return Array.from({ length: n.length >> 1 }, (_, i) => ({ x: n[2 * i]!, y: n[2 * i + 1]! }));
  };
  const stale = async (root: string) => (await validateRendered(loadTalk(root))).filter((d) => d.code === 'connector-stale');

  it('connect bytes equal the GUI composite apart from data-made', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const mine = talk(), gui = talk();
    const r = await composeTool(mine)({ intent: 'connect', ...ends, points: [{ x: 100, y: 100 }, { x: 400, y: 100 }] });
    expect(r.isError, r.text).toBe(false);
    expect(r.text.split('\n')[0]).toBe('Connected #c4-eye to #bugchip as #c4-x-wire-0000 at beat dfb.needs.');
    applyEdit(gui, null, guiConnect(gui, 'M 100 100 L 400 100').op as EditParams);
    for (const f of ['scenes/dfb.html', 'talk.json']) {
      expect(read(mine, f).replaceAll('data-made="claude"', 'data-made="app"'), f).toBe(read(gui, f));
    }
    expect(read(mine, 'scenes/dfb.html').match(/data-made="claude"/g)).toHaveLength(2);
  });

  it('validate --render is clean for points on the route', async () => {
    const probe = talk();
    applyEdit(probe, null, guiConnect(probe, 'M 100 100 L 400 100').op as EditParams);
    const [off] = await stale(probe); // a d off the route is caught, and its message quotes the route
    const route = off!.message.match(/its route is "([^"]+)"/)![1]!;
    const root = talk();
    const r = await composeTool(root)({ intent: 'connect', ...ends, points: pointsOf(route), head: 'both' });
    expect(r.isError, r.text).toBe(false);
    expect(await stale(root)).toEqual([]);
  }, 120_000);

  it('a curve connect through the quoted a, c1, c2, b validates clean', async () => {
    const probe = talk();
    applyEdit(probe, null, composeAt(probe, { intent: 'connect', ...ends, anchors: { from: 'auto', to: 'auto' }, d: 'M 1 2 L 10 0', heads: ['to'], route: 'curve' }).op as EditParams);
    const route = (await stale(probe))[0]!.message.match(/its route is "([^"]+)"/)![1]!;
    expect(route).toMatch(/^M [-\d. ]+ C /);
    const root = talk();
    const r = await composeTool(root)({ intent: 'connect', ...ends, points: pointsOf(route), route: 'curve' });
    expect(r.isError, r.text).toBe(false);
    expect(await stale(root)).toEqual([]);
    const three = await composeTool(talk())({ intent: 'connect', ...ends, points: pointsOf(route).slice(0, 3), route: 'curve' });
    expect(three).toEqual({ isError: true, text: expect.stringContaining('points: a curve takes exactly four points') });
  }, 120_000);

  it('an unknown endpoint id is refused', async () => {
    const root = talk(), before = read(root, 'scenes/dfb.html');
    const r = await composeTool(root)({ intent: 'connect', ...ends, to: 'nope', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] });
    expect(r).toEqual({ isError: true, text: expect.stringContaining('(no-target)') });
    const few = await composeTool(root)({ intent: 'connect', ...ends, points: [{ x: 0, y: 0 }] });
    expect(few).toEqual({ isError: true, text: expect.stringContaining('points: expected') });
    const zig = await composeTool(root)({ intent: 'connect', ...ends, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }], route: 'zigzag' });
    expect(zig).toEqual({ isError: true, text: 'route: expected straight, elbow or curve, not zigzag' });
    const proto = await composeTool(root)({ intent: 'connect', ...ends, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }], head: 'constructor' });
    expect(proto).toEqual({ isError: true, text: 'head: expected end, start, both or none, not constructor' });
    expect(read(root, 'scenes/dfb.html')).toBe(before);
  });
});

describe('talk_compose arrowToConnector', () => {
  const id = 'c4-x-arrow-0000', arrow = { from: { x: 100, y: 100 }, to: { x: 400, y: 100 } };
  const place = (root: string) => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    applyEdit(root, null, composeAt(root, { intent: 'insert', kind: 'arrow', beat: 'dfb.needs', root: 'c4', ...arrow }).op as EditParams);
    return read(root, 'talk.json');
  };
  const chapters = (json: string) => JSON.stringify(JSON.parse(json).chapters);

  it('convert bytes equal the GUI composite apart from data-made', async () => {
    const mine = talk(), gui = talk();
    place(mine); place(gui);
    const r = await composeTool(mine)({ intent: 'arrowToConnector', id, to: 'bugchip' });
    expect(r.isError, r.text).toBe(false);
    expect(r.text.split('\n')[0]).toBe(`Converted #${id} into a connector from a free end to #bugchip.`);
    applyEdit(gui, null, composeAt(gui, { intent: 'arrowToConnector', id, to: 'bugchip', anchors: { to: 'auto' }, d: 'M 100 100 L 400 100', heads: ['to'] }).op as EditParams);
    for (const f of ['scenes/dfb.html', 'talk.json']) {
      expect(read(mine, f).replaceAll('data-made="claude"', 'data-made="app"'), f).toBe(read(gui, f));
    }
    expect(read(mine, 'scenes/dfb.html').match(/data-made="claude"/g)).toHaveLength(2);
  });

  it('the arrow\'s id and lifetime steps survive', async () => {
    const root = talk(), spine = place(root);
    expect(spine).toContain(`"#${id}"`);
    const r = await composeTool(root)({ intent: 'arrowToConnector', id, to: 'bugchip' });
    expect(r.isError, r.text).toBe(false);
    expect(read(root, 'scenes/dfb.html')).toMatch(new RegExp(`<path id="${id}" d="M 100 100 L 400 100"[^>]*data-to="bugchip"`));
    expect(read(root, 'scenes/dfb.html')).not.toContain('class="x-arrow"');
    expect(chapters(read(root, 'talk.json'))).toBe(chapters(spine).replaceAll(`"#${id}"`, `"#${id}, #${id}-head-to"`));
  });

  it('an elbow or curve convert without points is refused without writing', async () => {
    const root = talk();
    place(root);
    const before = read(root, 'scenes/dfb.html');
    for (const route of ['elbow', 'curve']) {
      const r = await composeTool(root)({ intent: 'arrowToConnector', id, to: 'bugchip', route });
      expect(r).toEqual({ isError: true, text: `points: a ${route} convert takes the points of its route from talk_layout; only a straight one defaults to the arrow's ends` });
    }
    expect(read(root, 'scenes/dfb.html')).toBe(before);
  });

  it('a curve convert through four points writes M a C c1 c2 b', async () => {
    const root = talk();
    place(root);
    const points = [{ x: 100, y: 100 }, { x: 200, y: 50 }, { x: 300, y: 150 }, { x: 400, y: 100 }];
    const r = await composeTool(root)({ intent: 'arrowToConnector', id, to: 'bugchip', route: 'curve', points });
    expect(r.isError, r.text).toBe(false);
    expect(read(root, 'scenes/dfb.html')).toMatch(new RegExp(`<path id="${id}" d="M 100 100 C 200 50 300 150 400 100"`));
  });
});
