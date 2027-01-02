// The core schema is imported from source so the round trip and whitelist meet the real validator.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KEYFRAME_PROPS, parsePreset } from '../../core/src/presets/schema.ts';
import * as AppCore from '../src/index.ts';
import * as E from '../src/preset-editor.ts';
import { getResultSchema, type Preset } from '../src/preset-protocol.ts';
import { fixtureJSON, rpcDir } from './support/fixtures.ts';

const flyIn = (): Preset =>
  getResultSchema.parse((fixtureJSON('presets.get.response.json', join(rpcDir, 'presets')) as { result: unknown }).result).doc;
const valid = (doc: Preset) => expect(parsePreset(doc).problems).toEqual([]);

describe('preset editor drafts', () => {
  it('gives every draft a unique key that survives edits, and round-trips unchanged', () => {
    const [a, b] = [E.openDraft(flyIn()), E.openDraft(flyIn())];
    expect(a.key).not.toBe(b.key);
    expect(E.setMeta(a, { name: 'Zoom' }).key).toBe(a.key);
    expect(E.toDoc(a)).toStrictEqual(flyIn());
    expect(AppCore.openDraft).toBe(E.openDraft);
  });

  it('does not mutate the doc it opened', () => {
    const doc = flyIn();
    E.setKeyframeValue(E.setMeta(E.openDraft(doc), { dur: 2 }), 0, 0, 'opacity', 0.5);
    expect(doc).toStrictEqual(flyIn());
  });

  it('does not keep the caller objects it is given', () => {
    const kf: E.Keyframe[] = [{ opacity: 0 }, { opacity: 1 }];
    const a = E.updateCall(E.openDraft(flyIn()), 0, { kf });
    kf[1]!.opacity = 9;
    expect(a.doc.calls[0]!.kf[1]).toEqual({ opacity: 1 });
  });
});

describe('preset editor operations', () => {
  const d = () => E.openDraft(flyIn());

  it('sets and clears meta', () => {
    const doc = E.toDoc(E.setMeta(d(), { name: 'Rise', category: 'emphasis', dur: 1.2, description: undefined }));
    expect(doc).toMatchObject({ name: 'Rise', category: 'emphasis', dur: 1.2 });
    expect('description' in doc).toBe(false);
    valid(doc);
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
    expect(E.toDoc(two).calls[1]).toEqual(E.NEW_CALL);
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
  });

  it('adds, edits and removes keyframes', () => {
    const three = E.addKeyframe(d(), 0, 1, { offset: 0.5, opacity: 0.8 });
    // Expected offsets come from the fixture, so the check holds whether its keyframes carry offsets or not.
    const [first, last] = flyIn().calls[0]!.kf.map((k) => k['offset']);
    expect(E.toDoc(three).calls[0]!.kf.map((k) => k['offset'])).toEqual([first, 0.5, last]);
    const set = E.setKeyframeValue(three, 0, 1, 'scale', 1.1);
    expect(E.toDoc(set).calls[0]!.kf[1]).toEqual({ offset: 0.5, opacity: 0.8, scale: 1.1 });
    const cleared = E.setKeyframeValue(set, 0, 1, 'opacity', undefined);
    expect(E.toDoc(cleared).calls[0]!.kf[1]).toEqual({ offset: 0.5, scale: 1.1 });
    valid(E.toDoc(cleared));
    expect(E.toDoc(E.removeKeyframe(cleared, 0, 1)).calls).toEqual(flyIn().calls);
    expect(() => E.setKeyframeValue(d(), 0, 0, 'transform', 'scale(2)')).toThrow(/not an animatable property/);
    expect(() => E.removeKeyframe(E.removeKeyframe(d(), 0, 0), 0, 0)).toThrow(/at least one keyframe/);
    expect(() => E.addKeyframe(d(), 0, 9)).toThrow(/no keyframe slot 9/);
    const bad = { transform: 'scale(2)' } as E.Keyframe;
    expect(() => E.addKeyframe(d(), 0, 0, bad)).toThrow(/not an animatable property/);
    expect(() => E.addCall(d(), { ...E.NEW_CALL, kf: [bad] })).toThrow(/not an animatable property/);
    expect(() => E.updateCall(d(), 0, { kf: [bad] })).toThrow(/not an animatable property/);
  });

  it('refuses edits that break a required member or keyframe rule', () => {
    const noKf = { kf: undefined } as unknown as E.CallChanges;
    expect(() => E.updateCall(d(), 0, noKf)).toThrow(E.PresetEditError);
    expect(() => E.updateCall(d(), 0, { kf: [] })).toThrow(/at least one keyframe/);
    expect(() => E.addCall(d(), { ...E.NEW_CALL, kf: [] })).toThrow(/at least one keyframe/);
    expect(() => E.setKeyframeValue(d(), 0, 0, 'offset', 'x')).toThrow(/offset must be a number/);
    expect(() => E.addKeyframe(d(), 0, 0, { offset: 'x' } as unknown as E.Keyframe)).toThrow(/offset must be a number/);
  });

  it('setMeta changes only meta members', () => {
    const sneaky = { name: 'Rise', calls: [], id: 'x' } as Partial<Pick<Preset, 'name'>>;
    const doc = E.toDoc(E.setMeta(d(), sneaky));
    expect(doc).toStrictEqual({ ...flyIn(), name: 'Rise' });
  });
});

describe('the keyframe whitelist', () => {
  it('matches core KEYFRAME_PROPS', () => expect(E.KEYFRAME_WHITELIST).toEqual(KEYFRAME_PROPS));

  it('covers every keyframe property in the presets.get fixture', () => {
    const used = new Set(flyIn().calls.flatMap((c) => c.kf.flatMap((k) => Object.keys(k))));
    expect([...used].filter((p) => !E.isKeyframeProp(p))).toEqual([]);
  });
});
