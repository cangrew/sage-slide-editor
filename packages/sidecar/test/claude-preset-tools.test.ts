// talk_preset_list and talk_preset_get (B9.1): Claude reads the same merged preset listing as the
// picker (built-in, this talk's presets member, the personal library) through the sidecar's
// PresetLibrary, and the chat rows get a short summary. No SDK process, no model calls.
import fs from 'node:fs';
import path from 'node:path';
import { parsePreset, type Preset } from '@sage/core';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ToolContext } from '../src/claude/tools.ts';
import { talkTools } from '../src/claude/tools.ts';
import { summarize } from '../src/claude/translate.ts';
import { PresetLibrary } from '../src/presets/library.ts';
import { tempDir } from './theme-helpers.ts';

const doc = (id: string, name: string, patch: Record<string, unknown> = {}) => ({
  format: 'sage-preset/1', id, name, category: 'entrance', dur: 0.5,
  calls: [{ fn: 'anim', dur: 'dur', kf: [{ opacity: 0 }, { opacity: 1 }] }],
  ...patch,
});
const builtin = (id: string, name: string): Preset => parsePreset(doc(id, name)).preset!;
const unused = () => { throw new Error('not used'); };

function tools(presets: PresetLibrary | undefined, talkPresets: unknown) {
  const ctx: ToolContext = {
    talkRoot: '/talk', layout: unused, build: unused, materials: unused,
    spine: async () => ({ chapters: [], presets: talkPresets }),
    ...(presets ? { presets } : {}),
    app: { state: unused, goto: unused },
    frames: { render: unused, close: async () => {} },
  };
  const all = talkTools(ctx);
  return async (name: string, args: Record<string, unknown> = {}) => {
    const r = await all.find((t) => t.name === name)!.handler(args);
    return { text: r.content.map((c) => c.text).join('\n'), isError: !!r.isError };
  };
}

describe('preset tools', () => {
  let lib: string;
  let call: ReturnType<typeof tools>;
  beforeEach(() => {
    lib = tempDir('sage-claude-presets-');
    fs.writeFileSync(path.join(lib, 'swing.sagepreset'), JSON.stringify(doc('swing', 'Swing', { category: 'emphasis', description: 'A gentle swing' })));
    const library = new PresetLibrary({ library: lib, builtins: [builtin('fade', 'Fade')] });
    call = tools(library, { pop: doc('pop', 'Pop', { made: 'claude' }), fade: doc('fade', 'Talk fade') });
  });

  it('lists presets of all three scopes with their names and categories', async () => {
    const r = await call('talk_preset_list');
    expect(r.isError).toBe(false);
    const rows = r.text.split('\n');
    expect(rows).toContain('fade\tbuiltin\tFade\tentrance\t0.5 s\t');
    expect(rows).toContain('pop\ttalk\tPop\tentrance\t0.5 s\tmade by Claude');
    expect(rows).toContain('fade\ttalk\tTalk fade\tentrance\t0.5 s\t');
    expect(rows).toContain('swing\tlibrary\tSwing\temphasis\t0.5 s\tA gentle swing');
  });

  it('filters the list by scope and reports library notes', async () => {
    fs.writeFileSync(path.join(lib, 'broken.sagepreset'), '{ nope');
    const r = await call('talk_preset_list', { scope: 'library' });
    expect(r.text).toContain('swing\tlibrary');
    expect(r.text).not.toContain('\tbuiltin\t');
    expect(r.text).not.toContain('\ttalk\t');
    expect(r.text).toMatch(/broken\.sagepreset: skipped/);
  });

  it('gets the full document from each scope', async () => {
    for (const [id, scope, name] of [['fade', 'builtin', 'Fade'], ['fade', 'talk', 'Talk fade'], ['swing', 'library', 'Swing']]) {
      const r = await call('talk_preset_get', { id, scope });
      expect(r.isError).toBe(false);
      const body = JSON.parse(r.text.slice(r.text.indexOf('{')));
      expect(body).toMatchObject({ id, name, format: 'sage-preset/1' });
    }
  });

  it('without a scope, get prefers the talk, then the library, then built-in', async () => {
    expect((await call('talk_preset_get', { id: 'fade' })).text).toContain('"name": "Talk fade"');
    expect((await call('talk_preset_get', { id: 'swing' })).text).toMatch(/^swing \(library\)/);
  });

  it('an unknown id is an error naming the list tool', async () => {
    const r = await call('talk_preset_get', { id: 'nope' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/no preset "nope".*talk_preset_list/);
    const scoped = await call('talk_preset_get', { id: 'swing', scope: 'builtin' });
    expect(scoped.isError).toBe(true);
    expect(scoped.text).toMatch(/no builtin preset "swing"/);
  });

  it('reports an error when the library is not available', async () => {
    const none = tools(undefined, undefined);
    expect((await none('talk_preset_list')).isError).toBe(true);
    expect((await none('talk_preset_get', { id: 'fade' })).isError).toBe(true);
  });
});

describe('preset tool summaries', () => {
  const sum = (name: string, input: Record<string, unknown>) => summarize(`mcp__talk__${name}`, input, '/talk').summary;
  it('names the scope of a list and the id and scope of a get', () => {
    expect(sum('talk_preset_list', {})).toBe('all scopes');
    expect(sum('talk_preset_list', { scope: 'talk' })).toBe('talk');
    expect(sum('talk_preset_get', { id: 'swing' })).toBe('swing');
    expect(sum('talk_preset_get', { id: 'swing', scope: 'library' })).toBe('swing (library)');
  });
});
