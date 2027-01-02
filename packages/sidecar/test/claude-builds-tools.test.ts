// talk_builds (F5.4): Claude reads and changes a beat's build steps through the sidecar's setBuilds
// on a real Session (a temp copy of the ISSTA fixture). Steps are checked with checkBuildStep and
// the preset catalog first, so a bad step writes nothing, and each write is one exact inverse.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FrameRenderer } from '../src/claude/frames.ts';
import { talkTools, type ToolContext } from '../src/claude/tools.ts';
import { spineToolBeat, summarize } from '../src/claude/translate.ts';
import type { EditResult } from '../src/protocol.ts';
import { Session } from '../src/session.ts';
import { tempTalk } from './helpers.ts';

const noFrames: FrameRenderer = { render: async () => ({ errors: [] }), close: async () => {} };
const fail = async (): Promise<never> => { throw new Error('not used'); };

describe('talk_builds', () => {
  const t = tempTalk();
  let session: Session;
  let last: EditResult | undefined;
  let call: (args: Record<string, unknown>) => Promise<{ text: string; isError: boolean }>;
  const spineText = () => fs.readFileSync(path.join(t.root, 'talk.json'), 'utf8');
  const builds = () => (JSON.parse(spineText()) as { chapters: { id: string; beats: { id: string; builds?: unknown }[] }[] })
    .chapters.find((c) => c.id === 'tools')!.beats.find((b) => b.id === 'd4c')!.builds;

  beforeAll(async () => {
    session = new Session({ changed: () => {}, built: () => {} }, undefined, () => {}, 60);
    await session.open({ path: t.root, watch: false });
    const ctx: ToolContext = {
      talkRoot: t.root, layout: () => session.layout(), build: fail, materials: () => ({ dirs: [], entries: [] }) as never,
      edit: async (p) => (last = await session.edit(p, 'claude')), app: { state: fail, goto: fail }, frames: noFrames,
    };
    const tool = talkTools(ctx).find((x) => x.name === 'talk_builds')!;
    call = async (args) => {
      const r = await tool.handler(args);
      return { text: r.content.map((c) => c.text).join('\n'), isError: !!r.isError };
    };
  }, 60_000);
  afterAll(async () => { await session.close(); t.cleanup(); });

  it('add then get round-trips, and the canvas follows the beat', async () => {
    const a = await call({ beat: 'tools.d4c', action: 'add', steps: [{ sel: '#c5', effect: 'in', t: 0.5 }] });
    expect(a.isError, a.text).toBe(false);
    expect(a.text).toMatch(/^Added 1 build step at beat tools\.d4c\.\nChanged: talk\.json\.\nIt is hold \d+ at t = [\d.]+ s/);
    expect(spineToolBeat(a.text)).toBe('tools.d4c');
    const b = await call({ beat: 'tools.d4c', action: 'add', steps: [{ sel: '#c5-eye', preset: 'rise', t: 1 }] });
    expect(b.isError, b.text).toBe(false);
    expect(builds()).toEqual([{ sel: '#c5', effect: 'in', t: 0.5 }, { sel: '#c5-eye', preset: 'rise', t: 1 }]);
    const g = await call({ beat: 'd4c', action: 'get' });
    expect(g.isError, g.text).toBe(false);
    expect(g.text.split('\n').slice(1)).toEqual(['0\t{"sel":"#c5","effect":"in","t":0.5}', '1\t{"sel":"#c5-eye","preset":"rise","t":1}']);
  });

  it('invalid steps return their problems and write nothing', async () => {
    const before = spineText();
    const r = await call({ beat: 'tools.d4c', action: 'add', steps: [{ sel: '#c5', effect: 'in' }, { sel: '#c5', preset: 'no-such', t: 0 }, { effect: 'in', t: 0 }] });
    expect(r.isError).toBe(true);
    expect(r.text).toBe([
      'No build steps were written:',
      '- step 0: a step that starts at the beat needs t',
      '- step 1: "no-such" is not a known preset',
      '- step 2: sel must be a non-empty string',
    ].join('\n'));
    expect((await call({ beat: 'tools.d4c', action: 'set', steps: 'x' })).isError).toBe(true);
    expect(spineText()).toBe(before);
  });

  it('refuses preset param problems, unknown step keys and bad selectors, writing nothing', async () => {
    const before = spineText();
    const r = await call({ beat: 'tools.d4c', action: 'add', steps: [
      { sel: '#c5', preset: 'rise', t: 0, params: { speed: 3 } },
      { sel: '#c5', preset: 'rise', t: 0, params: { distance: 'far' } },
      { sel: '#c5', preset: 'rise', t: 0, dur: 0 },
      { sel: '#c5-eye', effect: 'in', t: 1, duration: 3 },
      { sel: '#c5[', effect: 'in', t: 0 },
    ] });
    expect(r.isError).toBe(true);
    const lines = r.text.split('\n');
    expect(lines[0]).toBe('No build steps were written:');
    expect(lines.slice(1).map((l) => l.slice(0, 11))).toEqual(['- step 0: p', '- step 1: p', '- step 2: p', '- step 3: u', '- step 4: s']);
    expect(r.text).toContain('- step 0: preset "rise": params.speed: unknown param');
    expect(r.text).toMatch(/- step 1: preset "rise": params\.distance: is not a number/);
    expect(r.text).toContain('- step 3: unknown step key "duration"');
    expect(r.text).toMatch(/- step 4: sel "#c5\[" is not a valid CSS selector/);
    expect(spineText()).toBe(before);
  });

  it('refuses a remove without sel, and empty steps for set and add', async () => {
    expect(await call({ beat: 'tools.d4c', action: 'remove' })).toEqual({ isError: true, text: 'remove needs sel (the selector of the steps to drop).' });
    expect((await call({ beat: 'tools.d4c', action: 'add', steps: [] })).isError).toBe(true);
  });

  it('remove by sel drops every step with that selector', async () => {
    const r = await call({ beat: 'tools.d4c', action: 'remove', sel: '#c5' });
    expect(r.isError, r.text).toBe(false);
    expect(r.text.split('\n')[0]).toBe('Removed 1 build step of #c5 at beat tools.d4c.');
    expect(builds()).toEqual([{ sel: '#c5-eye', preset: 'rise', t: 1 }]);
    expect(await call({ beat: 'tools.d4c', action: 'remove', sel: '#nope' })).toEqual({ isError: true, text: 'No build step of tools.d4c has sel #nope.' });
  });

  it('set null removes the builds key', async () => {
    const r = await call({ beat: 'tools.d4c', action: 'set', steps: null });
    expect(r.isError, r.text).toBe(false);
    expect(r.text.split('\n')[0]).toBe('Removed the builds at beat tools.d4c.');
    expect(builds()).toBeUndefined();
    expect((await call({ beat: 'tools.d4c', action: 'get' })).text).toMatch(/^Builds of tools\.d4c \(hold \d+, "[^"]+"\): none\.$/);
  });

  it('set null or [] on a beat with no builds writes nothing and says so', async () => {
    const before = spineText();
    expect(await call({ beat: 'tools.d4c', action: 'set', steps: null })).toEqual({ isError: true, text: 'Beat tools.d4c has no builds to remove.' });
    expect(await call({ beat: 'tools.d4c', action: 'set', steps: [] })).toEqual({ isError: true, text: 'Beat tools.d4c has no builds to remove.' });
    expect(spineText()).toBe(before);
  });

  it('set [] removes the builds key, like the last remove', async () => {
    await call({ beat: 'tools.d4c', action: 'add', steps: [{ sel: '#c5', effect: 'in', t: 0 }] });
    const r = await call({ beat: 'tools.d4c', action: 'set', steps: [] });
    expect(r.text.split('\n')[0]).toBe('Removed the builds at beat tools.d4c.');
    expect(builds()).toBeUndefined();
  });

  it('the inverse of a set is exact', async () => {
    const before = spineText();
    const r = await call({ beat: 'tools.d4c', action: 'set', steps: [{ sel: '#c5', effect: 'show', t: 0 }, { sel: '#c5-eye', effect: 'in', start: 'after' }] });
    expect(r.isError, r.text).toBe(false);
    expect(r.text.split('\n')[0]).toBe('Set 2 build steps at beat tools.d4c.');
    expect(spineText()).not.toBe(before);
    await session.revert(last!.inverse);
    expect(spineText()).toBe(before);
  });

  it('get caps a long list of steps', async () => {
    const file = path.join(t.root, 'talk.json');
    const spine = JSON.parse(spineText());
    const beat = spine.chapters.find((c: { id: string }) => c.id === 'tools').beats.find((b: { id: string }) => b.id === 'd4c');
    const many = Array.from({ length: 60 }, (_, i) => ({ sel: `#m${i}${' .x'.repeat(200)}`, effect: 'in', t: 0 }));
    fs.writeFileSync(file, JSON.stringify({ ...spine, chapters: spine.chapters.map((c: { id: string; beats: unknown[] }) => c.id !== 'tools' ? c
      : { ...c, beats: c.beats.map((b) => b === beat ? { ...beat, builds: many } : b) }) }, null, 2));
    const g = await call({ beat: 'tools.d4c', action: 'get' });
    const rows = g.text.split('\n');
    expect(rows[1]).toMatch(/^0\t\{"sel":"#m0 \.x/);
    expect(rows.length).toBeLessThan(55);
    expect(rows.every((l) => l.length <= 400)).toBe(true);
    expect(rows.at(-1)).toMatch(/^\(\d+ more steps left out\)$/);
    await call({ beat: 'tools.d4c', action: 'set', steps: null });
  });

  it('an unknown beat or action', async () => {
    expect(await call({ beat: 'nope', action: 'get' })).toEqual({ isError: true, text: 'no beat matches "nope". Call talk_layout for the list.' });
    expect((await call({ beat: 'tools.d4c', action: 'swap' })).isError).toBe(true);
  });

  it('summarizes its row as the action and beat', () => {
    expect(summarize('mcp__talk__talk_builds', { beat: 'tools.d4c', action: 'add' }, '/t')).toEqual({ summary: 'add tools.d4c' });
  });
});
