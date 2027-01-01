import { describe, expect, it } from 'vitest';
import type { BuildRow } from '@sage/app-core/animation-model';
import type { Preset } from '@sage/app-core/preset-protocol';
import { commandSchema } from '../src/shared/commands.ts';
import { colourValue, easeChoices, optionsView, setCommand, startChoices } from '../src/renderer/src/animations/options-model.ts';

const row = (step: Record<string, unknown>, category?: BuildRow['category']): BuildRow => ({
  origin: 'build', beat: 'c.b', index: 1, sel: '#box', start: 0, label: 'x', unknownPreset: false, invalid: false, step, cue: null,
  ...(typeof step.preset === 'string' ? { preset: step.preset } : {}), ...(category ? { category } : {}),
});

const preset = (category: Preset['category']): Preset => ({
  format: 'sage-preset/1', id: 'fly-in', name: 'Fly In', category, dur: 0.8,
  calls: [{ fn: 'anim', at: 0, dur: 1, kf: [{ offset: 0 }, { offset: 1 }] }],
  params: {
    distance: { type: 'number', label: 'Distance', default: 40, min: 0, max: 200, step: 5 },
    from: { type: 'enum', default: 'left', values: { left: { x: -1 }, right: { x: 1 } } },
    tint: { type: 'color', label: 'Tint', default: 'var(--accent)' },
  },
});

describe('effect options model', () => {
  it('gives each param type its control, with the step value over the default', () => {
    const v = optionsView(row({ sel: '#box', preset: 'fly-in', params: { from: 'right' } }, 'entrance'), preset('entrance'));
    expect(v.params).toStrictEqual([
      { kind: 'number', key: 'distance', label: 'Distance', value: 40 },
      { kind: 'enum', key: 'from', label: 'from', value: 'right', options: ['left', 'right'] },
      { kind: 'color', key: 'tint', label: 'Tint', value: 'var(--accent)' },
    ]);
  });

  it('reads start, delay, duration and easing with their defaults', () => {
    const v = optionsView(row({ sel: '#box', preset: 'fly-in', start: 'after', t: 0.5 }, 'entrance'), preset('entrance'));
    expect(v).toMatchObject({ start: 'after', delay: 0.5, duration: 0.8, ease: null, timed: true });
    expect(optionsView(row({ sel: '#box', effect: 'out', dur: 2, ease: 'in' }), null)).toMatchObject({ start: 'beat', delay: 0, duration: 2, ease: 'in', params: [] });
    expect(optionsView(row({ sel: '#box', effect: 'show' }), null)).toMatchObject({ timed: false, stagger: null });
  });

  it('hides repeat until core unrolls it (B1.4)', () => {
    expect(optionsView(row({ sel: '#box', preset: 'pulse', repeat: 3 }, 'emphasis'), preset('emphasis')).repeat).toBeNull();
    expect(optionsView(row({ sel: '#box', preset: 'fly-in' }, 'entrance'), preset('entrance')).repeat).toBeNull();
    expect(optionsView(row({ sel: '#box', effect: 'in' }), null).repeat).toBeNull();
  });

  it('shows easing and stagger only on in and out effects, which core applies them to', () => {
    const fly = optionsView(row({ sel: '#box', preset: 'fly-in', ease: 'in', stagger: 0.1 }, 'entrance'), preset('entrance'));
    expect(fly).toMatchObject({ eased: false, ease: null, stagger: null });
    expect(optionsView(row({ sel: '#box', effect: 'in', stagger: 0.2 }), null)).toMatchObject({ eased: true, stagger: 0.2 });
    expect(optionsView(row({ sel: '#box', effect: 'hide' }), null)).toMatchObject({ eased: false, stagger: null });
  });

  it('refuses an ease core rejects and a repeat over 10', () => {
    const set = { type: 'anim.set', ref: 'c.b', index: 0 };
    expect(commandSchema.safeParse({ ...set, ease: 'bouncy' }).success).toBe(false);
    expect(commandSchema.safeParse({ ...set, ease: 'cubic-bezier(0.2, 0, 0, 1)' }).success).toBe(true);
    expect(commandSchema.safeParse({ ...set, repeat: 11 }).success).toBe(false);
  });

  it('clamps what it commits and builds a valid anim.set', () => {
    const r = row({ sel: '#box', preset: 'pulse' }, 'emphasis');
    const p = preset('emphasis');
    const cmd = setCommand(r, { t: -2, dur: 90, stagger: 61, repeat: 2.6 }, p);
    expect(cmd).toStrictEqual({ type: 'anim.set', ref: 'c.b', index: 1, t: 0, dur: 60, stagger: 60, repeat: 3 });
    expect(setCommand(r, { repeat: 0 }, p).repeat).toBe(1);
    expect(setCommand(r, { repeat: 40 }, p).repeat).toBe(10);
    expect(setCommand(r, { params: { distance: 500 } }, p).params).toStrictEqual({ distance: 200 });
    expect(setCommand(r, { params: { distance: -5 } }, p).params).toStrictEqual({ distance: 0 });
    expect(setCommand(r, { ease: null, dur: null }, p)).toMatchObject({ ease: null, dur: null });
    expect(commandSchema.safeParse(cmd).success).toBe(true);
  });

  it('shows the param value core plays: a clamped number, or the default for an unknown option or colour', () => {
    const v = optionsView(row({ sel: '#box', preset: 'fly-in', params: { distance: 500, from: 'top', tint: 'not a colour' } }, 'entrance'), preset('entrance'));
    expect(v.params.map((c) => c.value)).toStrictEqual([200, 'left', 'var(--accent)']);
    expect(optionsView(row({ sel: '#box', preset: 'fly-in', params: { from: 'constructor' } }, 'entrance'), preset('entrance')).params[1]?.value).toBe('left');
  });

  it('adds an unknown start or ease to its menu, so any real choice commits', () => {
    const v = optionsView(row({ sel: '#box', effect: 'in', start: 'soon', ease: 'ease-in' }), null);
    expect(v.start).toBe('soon');
    expect(startChoices(v.start).map(([k]) => k)).toStrictEqual(['beat', 'with', 'after', 'soon']);
    expect(startChoices('with').map(([k]) => k)).toStrictEqual(['beat', 'with', 'after']);
    expect(easeChoices(v.ease).map(([k]) => k)).toStrictEqual(['', 'out', 'inOut', 'in', 'spring', 'linear', 'ease-in']);
    expect(easeChoices(null)).toHaveLength(6);
  });

  it('removes a blank colour and refuses one core would not play', () => {
    expect(colourValue('  ')).toBeNull();
    expect(colourValue(' #ff0000 ')).toBe('#ff0000');
    expect(colourValue('var(--accent)')).toBe('var(--accent)');
    expect(colourValue('red blue')).toBeUndefined();
    expect(colourValue('url(x)')).toBeUndefined();
    expect(colourValue(`#${'f'.repeat(300)}`)).toBeUndefined();
  });
});
