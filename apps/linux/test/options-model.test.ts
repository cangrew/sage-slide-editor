import { describe, expect, it } from 'vitest';
import type { BuildRow } from '@sage/app-core/animation-model';
import type { Preset } from '@sage/app-core/preset-protocol';
import { commandSchema } from '../src/shared/commands.ts';
import { optionsView, setCommand } from '../src/renderer/src/animations/options-model.ts';

const row = (step: Record<string, unknown>, category?: BuildRow['category']): BuildRow => ({
  origin: 'build', beat: 'c.b', index: 1, sel: '#box', start: 0, label: 'x', unknownPreset: false, invalid: false, step, cue: null,
  ...(typeof step.preset === 'string' ? { preset: step.preset } : {}), ...(category ? { category } : {}),
});

const call = (fn: 'anim' | 'draw' | 'type') => ({ fn, at: 0, dur: 1, kf: [{ offset: 0 }, { offset: 1 }] });
const preset = (category: Preset['category'], fns: ('anim' | 'draw' | 'type')[] = ['anim']): Preset => ({
  format: 'sage-preset/1', id: 'fly-in', name: 'Fly In', category, dur: 0.8, calls: fns.map(call),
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
      { kind: 'number', key: 'distance', label: 'Distance', value: 40, min: 0, max: 200, step: 5 },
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

  it('shows repeat only on emphasis presets', () => {
    expect(optionsView(row({ sel: '#box', preset: 'pulse', repeat: 3 }, 'emphasis'), preset('emphasis')).repeat).toBe(3);
    expect(optionsView(row({ sel: '#box', preset: 'pulse' }, 'emphasis'), preset('emphasis')).repeat).toBe(1);
    expect(optionsView(row({ sel: '#box', preset: 'fly-in' }, 'entrance'), preset('entrance')).repeat).toBeNull();
    expect(optionsView(row({ sel: '#box', effect: 'in' }), null).repeat).toBeNull();
  });

  it('shows stagger only when the step lowers to anim calls', () => {
    expect(optionsView(row({ sel: '#box', preset: 'fly-in', stagger: 0.1 }, 'entrance'), preset('entrance')).stagger).toBe(0.1);
    expect(optionsView(row({ sel: '#box', preset: 'fly-in' }, 'entrance'), preset('entrance', ['draw', 'type'])).stagger).toBeNull();
    expect(optionsView(row({ sel: '#box', effect: 'in' }), null).stagger).toBe(0);
  });

  it('clamps what it commits and builds a valid anim.set', () => {
    const r = row({ sel: '#box', preset: 'pulse' }, 'emphasis');
    const p = preset('emphasis');
    const cmd = setCommand(r, { t: -2, dur: 90, stagger: 61, repeat: 2.6 }, p);
    expect(cmd).toStrictEqual({ type: 'anim.set', ref: 'c.b', index: 1, t: 0, dur: 60, stagger: 60, repeat: 3 });
    expect(setCommand(r, { repeat: 0 }, p).repeat).toBe(1);
    expect(setCommand(r, { params: { distance: 500 } }, p).params).toStrictEqual({ distance: 200 });
    expect(setCommand(r, { params: { distance: -5 } }, p).params).toStrictEqual({ distance: 0 });
    expect(setCommand(r, { ease: null, dur: null }, p)).toMatchObject({ ease: null, dur: null });
    expect(commandSchema.safeParse(cmd).success).toBe(true);
  });
});
