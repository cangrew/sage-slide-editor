// preset-editor.ts: the pure draft model behind the preset editor. The core schema is imported
// straight from source so the round trip and the whitelist are checked against the real validator.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KEYFRAME_PROPS, parsePreset } from '../../core/src/presets/schema.ts';
import * as E from '../src/preset-editor.ts';
import { getResultSchema, type Preset } from '../src/preset-protocol.ts';
import { fixtureJSON, rpcDir } from './support/fixtures.ts';

const flyIn = (): Preset =>
  getResultSchema.parse((fixtureJSON('presets.get.response.json', join(rpcDir, 'presets')) as { result: unknown }).result).doc;
const valid = (doc: Preset) => expect(parsePreset(doc).problems).toEqual([]);

describe('preset editor drafts', () => {
  it('gives every draft a unique key', () => {
    const keys = [E.openDraft(flyIn()), E.openDraft(flyIn()), E.openDraft(flyIn())].map((d) => d.key);
    expect(new Set(keys).size).toBe(3);
  });

  it('keeps its key across edits', () => {
    const d = E.openDraft(flyIn());
    expect(E.setMeta(d, { name: 'Zoom' }).key).toBe(d.key);
  });

  it('duplicates under a preset id no other preset uses', () => {
    expect(E.uniquePresetId('fly-in', [])).toBe('fly-in-copy');
    expect(E.uniquePresetId('fly-in', ['fly-in-copy', 'fly-in-copy-2'])).toBe('fly-in-copy-3');
    const d = E.duplicateDraft(flyIn(), ['fly-in', 'fly-in-copy']);
    expect(E.toDoc(d).id).toBe('fly-in-copy-2');
    expect(E.toDoc(d).name).toBe('Fly In copy');
    valid(E.toDoc(d));
  });

  it('drops the Claude stamp and keeps the name in bounds on duplicate', () => {
    const doc = E.toDoc(E.duplicateDraft({ ...flyIn(), made: 'claude', name: 'S'.repeat(80) }, []));
    expect('made' in doc).toBe(false);
    expect(doc.name).toBe(`${'S'.repeat(75)} copy`);
    valid(doc);
  });

  it('round-trips a preset unchanged', () => {
    expect(E.toDoc(E.openDraft(flyIn()))).toStrictEqual(flyIn());
  });

  it('does not mutate the doc it opened', () => {
    const doc = flyIn();
    E.setKeyframeValue(E.setMeta(E.openDraft(doc), { dur: 2 }), 0, 0, 'opacity', 0.5);
    expect(doc).toStrictEqual(flyIn());
  });
});

describe('preset editor operations', () => {
  const d = () => E.openDraft(flyIn());

  it('sets and clears meta', () => {
    const doc = E.toDoc(E.setMeta(d(), { name: 'Rise', category: 'emphasis', dur: 1.2, description: undefined }));
    expect(doc).toMatchObject({ name: 'Rise', category: 'emphasis', dur: 1.2 });
    expect('description' in doc).toBe(false);
    valid(doc);
    // Past the type check: required members stay, and only meta keys apply.
    expect(() => E.setMeta(d(), { dur: undefined } as never)).toThrow(/needs "dur"/);
    expect(E.toDoc(E.setMeta(d(), { calls: [] } as never)).calls).toEqual(flyIn().calls);
  });

  it('sets, replaces and removes params', () => {
    const added = E.setParam(d(), 'tint', { type: 'color', default: 'red' });
    expect(E.toDoc(added).params['tint']).toEqual({ type: 'color', default: 'red' });
    valid(E.toDoc(added));
    const gone = E.removeParam(added, 'distance');
    expect(Object.keys(E.toDoc(gone).params)).toEqual(['direction', 'tint']);
    expect(() => E.removeParam(d(), 'nope')).toThrow(E.PresetEditError);
  });

  it('adds, updates, moves and removes calls', () => {
    const two = E.addCall(d());
    expect(E.toDoc(two).calls).toHaveLength(2);
    expect(E.toDoc(two).calls[1]).toEqual(E.NEW_CALL);
    expect('sub' in E.toDoc(E.addCall(d(), { ...E.NEW_CALL, sub: undefined })).calls[1]!).toBe(false);
    const updated = E.updateCall(two, 1, { ease: 'linear', sub: ' .w' });
    expect(E.toDoc(updated).calls[1]).toMatchObject({ ease: 'linear', sub: ' .w' });
    const cleared = E.updateCall(updated, 1, { sub: undefined });
    expect('sub' in E.toDoc(cleared).calls[1]!).toBe(false);
    const moved = E.moveCall(cleared, 1, 0);
    expect(E.toDoc(moved).calls[0]!.ease).toBe('linear');
    valid(E.toDoc(moved));
    expect(E.toDoc(E.removeCall(moved, 0)).calls).toEqual(flyIn().calls);
    expect(() => E.removeCall(d(), 0)).toThrow(/at least one call/);
    expect(() => E.updateCall(d(), 5, {})).toThrow(/no call 5/);
    // A required member cannot be cleared, even past the type check.
    // @ts-expect-error kf is required
    expect(() => E.updateCall(d(), 0, { kf: undefined })).toThrow(/a call needs "kf"/);
  });

  it('adds, edits and removes keyframes', () => {
    const three = E.addKeyframe(d(), 0, 1, { offset: 0.5, opacity: 0.8 });
    expect(E.toDoc(three).calls[0]!.kf.map((k) => k['offset'])).toEqual([0, 0.5, 1]);
    const set = E.setKeyframeValue(three, 0, 1, 'scale', 1.1);
    expect(E.toDoc(set).calls[0]!.kf[1]).toEqual({ offset: 0.5, opacity: 0.8, scale: 1.1 });
    const cleared = E.setKeyframeValue(set, 0, 1, 'opacity', undefined);
    expect(E.toDoc(cleared).calls[0]!.kf[1]).toEqual({ offset: 0.5, scale: 1.1 });
    valid(E.toDoc(cleared));
    expect(E.toDoc(E.removeKeyframe(cleared, 0, 1)).calls).toEqual(flyIn().calls);
    expect(() => E.setKeyframeValue(d(), 0, 0, 'transform', 'scale(2)')).toThrow(/not an animatable property/);
    expect(() => E.removeKeyframe(E.removeKeyframe(d(), 0, 0), 0, 0)).toThrow(/at least one keyframe/);
    expect(() => E.addKeyframe(d(), 0, 9)).toThrow(/no keyframe slot 9/);
    expect(() => E.setKeyframeValue(d(), 0, 0, 'offset', '50%')).toThrow(/offset is a number in 0..1/);
    expect('opacity' in E.toDoc(E.addKeyframe(d(), 0, 0, { opacity: undefined })).calls[0]!.kf[0]!).toBe(false);
  });
});

describe('the keyframe whitelist', () => {
  it('matches core KEYFRAME_PROPS', () => expect(E.KEYFRAME_WHITELIST).toEqual(KEYFRAME_PROPS));

  it('covers every keyframe property in the presets.get fixture', () => {
    const used = new Set(flyIn().calls.flatMap((c) => c.kf.flatMap((k) => Object.keys(k))));
    expect([...used].filter((p) => !E.isKeyframeProp(p))).toEqual([]);
  });
});
