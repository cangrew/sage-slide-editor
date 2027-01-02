// setCue, deleteCue and insertCue through the app-core edit schema: decode, the undo title, and no element id.
import { describe, expect, it } from 'vitest';
import { CUE_OPTIONS } from '../../core/src/cues.ts';
import { CUE_METHODS, EDIT_OP_NAMES, editOpElementId, editOpSchema, editOpTitle, type EditOp } from '../src/edit-protocol.ts';

const key = { method: 'in', sel: '#c5-eye', nth: 0, text: "B.in('#c5-eye', 0.4, { dur: 0.8, y: 14 })" };
const cue = (set: object): EditOp => editOpSchema.parse({ op: 'setCue', args: { ref: 'tools.rr', key, set } });

describe('setCue', () => {
  it('decodes, keeping explicit nulls in opts and a null selector', () => {
    const wire = { op: 'setCue', args: { ref: 'tools.rr', key: { ...key, sel: null }, set: { t: 0.6, opts: { ease: 'inOut', y: null } } } };
    expect(editOpSchema.parse(wire)).toStrictEqual(wire);
    expect(EDIT_OP_NAMES).toContain('setCue');
  });

  it('refuses an object option value, a non-identifier key and a null top-level field', () => {
    for (const set of [{ opts: { ease: { a: 1 } } }, { opts: { 'a-b': 1 } }, { t: null }]) expect(() => cue(set)).toThrow();
  });

  it('refuses a prototype key in opts instead of dropping it', () => {
    for (const k of ['__proto__', 'constructor', 'prototype']) expect(() => cue({ opts: JSON.parse(`{"${k}":1}`) })).toThrow();
  });

  it('titles a retime apart from other option changes', () => {
    expect(editOpTitle(cue({ t: 1 }))).toBe('Retime Animation');
    expect(editOpTitle(cue({ t: 1, dur: 0.5 }))).toBe('Retime Animation');
    expect(editOpTitle(cue({ dur: 0.5, opts: { y: null } }))).toBe('Animation Options');
    expect(editOpTitle(cue({ method: 'out' }))).toBe('Animation Options');
  });

  it('has no element id: sel is a selector, not an element key', () => {
    expect(editOpElementId(cue({ t: 1 }))).toBeUndefined();
  });
});

describe('deleteCue', () => {
  const wire = { op: 'deleteCue', args: { ref: 'tools.rr', key: { ...key, sel: null } } };

  it('decodes with a null selector, titles Delete Animation, and has no element id', () => {
    const e = editOpSchema.parse(wire);
    expect(e).toStrictEqual(wire);
    expect(EDIT_OP_NAMES).toContain('deleteCue');
    expect(editOpTitle(e)).toBe('Delete Animation');
    expect(editOpElementId(e)).toBeUndefined();
  });

  it('refuses a missing key and a negative nth', () => {
    for (const args of [{ ref: 'a.b' }, { ref: 'a.b', key: { ...key, nth: -1 } }]) {
      expect(() => editOpSchema.parse({ op: 'deleteCue', args })).toThrow();
    }
  });
});

describe('insertCue', () => {
  const wire = { op: 'insertCue', args: { ref: 'tools.oh', cue: { method: 'in', sel: '#tin', t: 1, dur: 0.5, opts: { ease: 'inOut', fade: false } } } };

  it('decodes, titles Add Animation, and has no element id', () => {
    const e = editOpSchema.parse(wire);
    expect(e).toStrictEqual(wire);
    expect(EDIT_OP_NAMES).toContain('insertCue');
    expect(editOpTitle(e)).toBe('Add Animation');
    expect(editOpElementId(e)).toBeUndefined();
    expect(editOpSchema.parse({ op: 'insertCue', args: { ref: 'a.b', cue: { method: 'show', sel: null, t: 0 } } }).op).toBe('insertCue');
  });

  it('allows exactly the core CUE_OPTIONS methods', () => {
    expect(CUE_METHODS).toEqual(Object.keys(CUE_OPTIONS));
  });

  it('refuses an unknown method, a null or object option value, and a prototype key', () => {
    const bad = [{ method: 'nope' }, { method: 'toString' }, { opts: { y: null } }, { opts: { ease: { a: 1 } } }, { opts: JSON.parse('{"__proto__":1}') }, { dur: null }];
    for (const b of bad) expect(() => editOpSchema.parse({ ...wire, args: { ...wire.args, cue: { ...wire.args.cue, ...b } } })).toThrow();
  });
});
