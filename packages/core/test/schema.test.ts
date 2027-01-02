import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FORMAT_VERSION, parseSpine, SpineSchema } from '../src/schema.ts';
import { parseJsonAst } from '../src/jsonast.ts';
import { checkBuildStep } from '../src/builds.ts';
import { ISSTA, spineOf } from './helpers.ts';

describe('schema', () => {
  it('declares the format version', () => expect(FORMAT_VERSION).toBe('sage-talk/1'));

  it('accepts the ISSTA fixture spine (read at test time)', () => {
    const raw = JSON.parse(fs.readFileSync(path.join(ISSTA, 'talk.json'), 'utf8'));
    const r = parseSpine(raw);
    expect(r.spine).not.toBeNull();
    expect(r.diagnostics).toEqual([]);
  });

  it('accepts the PLAN 3.1 example shape (materials, public, empty beats)', () => {
    const r = SpineSchema.safeParse({
      format: 'sage-talk/1', title: 't', stage: { width: 1920, height: 1080 }, materials: { paper: '../paper' },
      defaults: { holdPad: 1 }, chapters: [{ id: 'omt', label: 'x', dark: true, private: true, beats: [] }, { id: 'b', label: 'B', backup: true }],
      public: { scene: 'scenes/end.html', beats: [{ id: 'end', label: 'Paper' }] },
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.chapters[1]!.beats).toEqual([]);
  });

  it.each([
    ['wrong format', { ...spineOf([]), format: 'sage-talk/2' }, 'format'],
    ['missing title', { format: 'sage-talk/1', chapters: [] }, 'title'],
    ['dotted beat id', spineOf([{ id: 'c', beats: [{ id: 'a.b' }] }]), 'chapters.0.beats.0.id'],
    ['negative hold', spineOf([{ id: 'c', beats: [{ id: 'a', hold: -1 }] }]), 'chapters.0.beats.0.hold'],
    ['chapters not an array', { format: 'sage-talk/1', title: 't', chapters: {} }, 'chapters'],
  ])('rejects %s with schema-invalid at the right path', (_n, raw, p) => {
    const r = parseSpine(raw);
    expect(r.spine).toBeNull();
    expect(r.diagnostics.map((d) => d.code)).toContain('schema-invalid');
    expect(r.diagnostics.find((d) => d.code === 'schema-invalid')!.message.startsWith(p + ':')).toBe(true);
  });

  it('locates diagnostics in the source text', () => {
    const text = JSON.stringify(spineOf([{ id: 'c', beats: [{ id: 'a', hold: -1 }] }]), null, 2);
    const r = parseSpine(JSON.parse(text), { file: 'talk.json', text, ast: parseJsonAst(text) });
    const d = r.diagnostics[0]!;
    expect(d.file).toBe('talk.json');
    expect(text.split('\n')[d.line! - 1]).toContain('"hold": -1');
  });

  it('reports unknown keys as warnings and still parses', () => {
    const r = parseSpine({ ...spineOf([{ id: 'c', beats: [{ id: 'a' }] }]), colour: 'red' });
    expect(r.spine).not.toBeNull();
    expect(r.diagnostics).toMatchObject([{ code: 'schema-unknown-key', severity: 'warning' }]);
  });

  describe('presets member', () => {
    const base = spineOf([{ id: 'c', beats: [{ id: 'a' }] }]);

    it('parses a spine with presets and keeps the member', () => {
      const presets = { x: { format: 'sage-preset/1', name: 'x', steps: [{ opacity: [0, 1] }] } };
      const r = parseSpine({ ...base, presets });
      expect(r.spine).not.toBeNull();
      expect(r.spine!.presets).toEqual(presets);
    });

    it('still parses when presets holds garbage', () => {
      const presets = { bad: 42, worse: null, odd: ['not', 'a', 'preset'], fn: 'function(){}' };
      const r = parseSpine({ ...base, presets });
      expect(r.spine).not.toBeNull();
      expect(r.spine!.presets).toEqual(presets);
      expect(r.diagnostics.filter((d) => d.code === 'schema-invalid')).toEqual([]);
    });

    it('gives no schema-unknown-key warning for presets', () => {
      const r = parseSpine({ ...base, presets: { x: {} } });
      expect(r.diagnostics.filter((d) => d.code === 'schema-unknown-key')).toEqual([]);
    });

    it.each([
      ['an array', []],
      ['null', null],
      ['a string', 'x'],
      ['a number', 7],
    ])('drops a presets member that is %s with a warning, keeping the spine', (_name, presets) => {
      const r = parseSpine({ ...base, presets });
      expect(r.spine).not.toBeNull();
      expect(r.spine!.presets).toBeUndefined();
      expect(r.diagnostics).toMatchObject([{ code: 'schema-ignored', severity: 'warning' }]);
      expect(r.diagnostics[0]!.message).toMatch(/^presets: expected an object/);
    });

    it('locates the ignored presets member in talk.json', () => {
      const text = JSON.stringify({ ...base, presets: [] }, null, 2);
      const r = parseSpine(JSON.parse(text), { file: 'talk.json', text, ast: parseJsonAst(text) });
      const line = text.split('\n').findIndex((l) => l.includes('"presets"')) + 1;
      expect(r.diagnostics).toMatchObject([{ code: 'schema-ignored', file: 'talk.json', line }]);
    });

    it('warns about a __proto__ preset the schema drops, without polluting prototypes', () => {
      const raw = JSON.parse(JSON.stringify(base).replace(/}$/, ',"presets":{"__proto__":{"polluted":1},"x":{"y":1}}}'));
      const r = parseSpine(raw);
      expect(r.spine).not.toBeNull();
      expect(Object.keys(r.spine!.presets!)).toEqual(['x']);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(r.diagnostics).toMatchObject([{ code: 'schema-ignored', severity: 'warning', message: expect.stringContaining('presets.__proto__') }]);
    });

    it('gives no schema-ignored warning for an object presets member or an absent one', () => {
      expect(parseSpine({ ...base, presets: { x: {}, constructor: {} } }).diagnostics).toEqual([]);
      expect(parseSpine(base).diagnostics).toEqual([]);
    });
  });

  describe('build steps', () => {
    const withBuilds = (builds: unknown[]) => {
      const spine = spineOf([{ id: 'c', beats: [{ id: 'a' }] }]);
      return { ...spine, chapters: spine.chapters.map((c) => ({ ...c, beats: c.beats.map((b) => ({ ...b, builds })) })) };
    };
    const parses = (builds: unknown[]) => {
      const r = parseSpine(withBuilds(builds));
      expect(r.spine).not.toBeNull();
      expect(r.diagnostics.filter((d) => d.code === 'schema-invalid')).toEqual([]);
      return r.spine!.chapters[0]!.beats[0]!.builds!;
    };

    it('parses an effect step and a preset step', () => {
      const builds = [{ sel: '#a', t: 0, effect: 'in', dur: 0.4 }, { sel: '#b', t: 1, preset: 'pop', params: { k: 1 } }];
      expect(parses(builds)).toEqual(builds);
    });

    it('still parses a step with both, a bad start and effect words', () => {
      const builds = [
        { sel: '#a', t: 0, effect: 'in', preset: 'pop' },
        { sel: '#b', t: 0, effect: 'show', start: 'later' },
        { sel: '#c', t: 0, effect: 'words', dur: '1s', colour: 'red' },
      ];
      const parsed = parses(builds);
      expect(parsed).toEqual(builds);
      for (const step of parsed) expect(checkBuildStep(step).errors).not.toEqual([]);
    });

    it('parses a start-anchored step with no t, like the S2 demo step', () => {
      const builds = [{ sel: '#demo-note', preset: 'fly-in', params: { direction: 'left' }, start: 'after' }];
      const parsed = parses(builds);
      expect(parsed).toEqual(builds);
      expect(checkBuildStep(parsed[0]!)).toEqual({ errors: [], warnings: [] });
    });

    it('still parses negative numbers and reports them', () => {
      const builds = [{ sel: '#x', t: -1, effect: 'in', dur: -3, repeat: -2.5, stagger: -1 }];
      const parsed = parses(builds);
      expect(parsed).toEqual(builds);
      expect(checkBuildStep(parsed[0]!).errors).toEqual([
        't must be a number of 0 or more',
        'dur must be a number of 0 or more',
        'stagger must be a number of 0 or more',
        'repeat must be a whole number of 1 or more',
      ]);
    });
  });
});
