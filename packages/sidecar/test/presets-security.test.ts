// B11.1 adversarial review of the preset library folder, presets.import and export, and Claude's
// preset tools. docs/security.md "Presets" indexes these cases.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { parsePreset, type Preset } from '@sage/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkClaudePreset, talkTools, type ToolContext } from '../src/claude/tools.ts';
import { decide } from '../src/claude/policy.ts';
import { PresetLibrary, PresetWriteError } from '../src/presets/library.ts';
import { PRESET_METHOD_NAMES, presetParamCheckers } from '../src/protocol.ts';
import { tempDir } from './theme-helpers.ts';

const doc = (id: string, patch: Record<string, unknown> = {}) => ({
  format: 'sage-preset/1', id, name: 'Fade', category: 'entrance', dur: 0.5,
  calls: [{ fn: 'anim', dur: 'dur', kf: [{ opacity: 0 }, { opacity: 1 }] }],
  ...patch,
});
const json = (id: string, patch: Record<string, unknown> = {}) => JSON.stringify(doc(id, patch));
const builtins: Preset[] = [parsePreset(doc('fade')).preset!];
/** Every file under dir with its bytes, so a test can show nothing changed. */
const snapshot = (dir: string): Record<string, string> => Object.fromEntries(
  fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort()
    .map((n) => [n, fs.lstatSync(path.join(dir, n)).isFile() ? fs.readFileSync(path.join(dir, n), 'utf8') : '<dir>']),
);

describe('library folder', () => {
  let root: string;
  let lib: string;
  let outside: string;
  beforeEach(() => {
    root = tempDir('sage-preset-sec-');
    lib = path.join(root, 'presets');
    outside = path.join(root, 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'zoom.sagepreset'), json('zoom'));
  });
  const library = () => new PresetLibrary({ library: lib, builtins });

  it('a symlinked library folder is neither read nor written through', () => {
    fs.symlinkSync(outside, lib);
    const before = snapshot(outside);
    expect(library().list(undefined).entries.filter((e) => e.scope === 'library')).toEqual([]);
    expect(library().get('zoom', 'library')).toBeNull();
    expect(() => library().save(doc('new'), false)).toThrow(PresetWriteError);
    expect(() => library().importText(json('new'))).toThrow(PresetWriteError);
    expect(snapshot(outside)).toEqual(before);
  });

  it('a symlinked file is skipped, and a replace swaps the link, never writing its target', () => {
    fs.mkdirSync(lib);
    fs.symlinkSync(path.join(outside, 'zoom.sagepreset'), path.join(lib, 'zoom.sagepreset'));
    const before = snapshot(outside);
    expect(library().list(undefined).notes.join('\n')).toMatch(/zoom\.sagepreset: skipped, a symlink/);
    expect(library().get('zoom', 'library')).toBeNull();
    library().save(doc('zoom', { name: 'Mine' }), true);
    expect(snapshot(outside)).toEqual(before);
    expect(fs.lstatSync(path.join(lib, 'zoom.sagepreset')).isFile()).toBe(true);
  });

  it('a planted ../ id never reads or writes outside the folder', () => {
    fs.mkdirSync(lib);
    fs.writeFileSync(path.join(lib, 'evil.sagepreset'), json('../outside/zoom'));
    const before = snapshot(root);
    for (const id of ['../outside/zoom', '..', '../../etc/passwd', 'a/b', 'a\\b', '%2e%2e', 'zoom\0']) {
      expect(library().get(id, 'library')).toBeNull();
      expect(() => library().save(doc(id), true)).toThrow(PresetWriteError);
      expect(() => library().importText(json(id))).toThrow(PresetWriteError);
    }
    expect(library().list(undefined).notes.join('\n')).toMatch(/evil\.sagepreset: skipped/);
    expect(snapshot(root)).toEqual(before);
  });

  it('refuses a 10 MB import before parsing it, over RPC and in the library', () => {
    fs.mkdirSync(lib);
    const text = json('big', { description: 'x'.repeat(10 * 1024 * 1024) });
    expect(presetParamCheckers['presets.import']({ text }).join('\n')).toMatch(/at most 64 KB/);
    const parse = vi.spyOn(JSON, 'parse');
    try {
      expect(() => library().importText(text)).toThrow(/larger than 64 KB/);
      expect(parse).not.toHaveBeenCalled();
    } finally { parse.mockRestore(); }
    expect(fs.readdirSync(lib)).toEqual([]);
  });

  it('concurrent saves from separate processes leave whole files, one winner per id and no temp files', async () => {
    const mod = path.resolve(import.meta.dirname, '../src/presets/library.ts');
    const script = `import { PresetLibrary, PresetWriteError } from ${JSON.stringify(mod)};
      const [lib, id, name] = process.argv.slice(1);
      const doc = { format: 'sage-preset/1', id, name, category: 'entrance', dur: 0.5, calls: [{ fn: 'anim', dur: 0.5, kf: [{ opacity: 1 }] }] };
      let out = 'saved';
      try { new PresetLibrary({ library: lib, builtins: [] }).save(doc, false); } catch (e) { out = e instanceof PresetWriteError ? 'refused' : 'error:' + e; }
      process.stdout.write(out);`;
    const run = (id: string, name: string) => promisify(execFile)(process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', script, lib, id, name], { cwd: import.meta.dirname });
    const same = await Promise.all(['A', 'B', 'C', 'D', 'E'].map((n) => run('same', n)));
    const distinct = await Promise.all(['a', 'b', 'c'].map((n) => run(`own-${n}`, n)));
    expect([...same, ...distinct].map((r) => r.stdout).filter((o) => o.startsWith('error:'))).toEqual([]);
    expect(same.filter((r) => r.stdout === 'saved')).toHaveLength(1);
    expect(distinct.every((r) => r.stdout === 'saved')).toBe(true);
    expect(fs.readdirSync(lib).sort()).toEqual(['own-a.sagepreset', 'own-b.sagepreset', 'own-c.sagepreset', 'same.sagepreset']);
    for (const f of fs.readdirSync(lib)) expect(parsePreset(JSON.parse(fs.readFileSync(path.join(lib, f), 'utf8'))).preset).not.toBeNull();
  }, 60_000);
});

describe('presets RPC never takes a path', () => {
  const valid: Record<string, Record<string, unknown>> = {
    'presets.list': {}, 'presets.get': { id: 'fade', scope: 'library' }, 'presets.expand': { id: 'fade', scope: 'builtin' },
    'presets.save': { doc: doc('x'), replace: false }, 'presets.import': { text: json('x') }, 'presets.export': { id: 'fade', scope: 'library' },
  };

  it('every presets method refuses a path, file, dir or library member', () => {
    for (const m of PRESET_METHOD_NAMES) {
      expect(presetParamCheckers[m](valid[m]), m).toEqual([]);
      for (const key of ['path', 'file', 'dir', 'library', 'filename'])
        expect(presetParamCheckers[m]({ ...valid[m], [key]: '/etc/passwd' }).length, `${m} ${key}`).toBeGreaterThan(0);
    }
  });
});

describe('Claude and the library', () => {
  const unused = () => { throw new Error('not used'); };
  const swing = doc('swing-in', { category: 'emphasis', calls: [{ fn: 'anim', dur: 'dur', kf: [{ rotate: -8 }, { rotate: 0 }] }] });

  it('no Claude tool reaches the library write path', async () => {
    const lib = tempDir('sage-claude-lib-');
    const library = new PresetLibrary({ library: lib, builtins });
    const writes = [vi.spyOn(library, 'save'), vi.spyOn(library, 'importText')];
    const edits: unknown[] = [];
    const ctx: ToolContext = {
      talkRoot: '/talk', layout: unused, build: unused, materials: unused,
      spine: async () => ({ chapters: [] }), presets: library,
      edit: async (p) => { edits.push(p); return { inverse: { patches: [] } as never, changed: ['talk.json'], ok: true, diagnostics: [] }; },
      app: { state: unused, goto: unused }, frames: { render: unused, close: async () => {} },
    };
    const tools = talkTools(ctx).filter((t) => t.name.startsWith('talk_preset_'));
    expect(tools.map((t) => t.name).sort()).toEqual(['talk_preset_get', 'talk_preset_list', 'talk_preset_save']);
    for (const t of tools) for (const scope of [undefined, 'library', 'builtin', 'talk'])
      await t.handler({ id: 'swing-in', preset: swing, ...(scope ? { scope } : {}) });
    for (const w of writes) expect(w).not.toHaveBeenCalled();
    expect(fs.readdirSync(lib)).toEqual([]);
    const talkOnly = { op: 'setPreset', args: { id: 'swing-in', preset: { ...swing, made: 'claude' } } };
    expect(edits).toEqual([talkOnly, talkOnly]); // scope omitted and scope 'talk'; library and builtin are refused
    // Claude's own file tools need the user's approval to write into the library folder.
    expect(decide('Write', { file_path: path.join(lib, 'x.sagepreset'), content: json('x') }, { talkRoot: '/talk', readRoots: ['/talk'], rules: [] }).kind).toBe('ask');
  });

  it('checkClaudePreset always stamps made claude, whatever made Claude sends', async () => {
    const ctx = { spine: async () => ({ chapters: [] }) };
    const claims = [undefined, null, 'app', 'claude', 'APP', '', 0, true, ['app'], { toString: 'app' }, 'app\u0000', 'claude '];
    for (const made of claims) {
      const c = await checkClaudePreset(ctx, made === undefined ? swing : { ...swing, made });
      expect(c.ok, JSON.stringify(made)).toBe(true);
      if (c.ok) expect([c.preset.made, (c.edit.args.preset as { made?: unknown }).made]).toEqual(['claude', 'claude']);
    }
  });
});
