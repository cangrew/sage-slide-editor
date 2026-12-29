import { describe, expect, it } from 'vitest';
import { memoryStore } from '@sage/app-core/platform';
import { FALLBACK_FRAMES, pickerEntries, presentFrames, toDisplays, type ScreenInfo } from '../src/main/present/displays.ts';
import { CHOICE_KEYS, recallChoice, rememberChoice } from '../src/main/present/choices.ts';

const screen = (id: number, label: string, x: number): ScreenInfo => ({
  id, label,
  bounds: { x, y: 0, width: 1920, height: 1080 },
  workArea: { x, y: 32, width: 1920, height: 1048 },
});
const laptop = screen(1, 'Built-in', 0), projector = screen(2, 'Projector', 1920);

describe('toDisplays', () => {
  it('marks the primary display as main and names unlabelled displays by position', () => {
    // Arrange
    const screens = [laptop, screen(7, '  ', 1920)];

    // Act
    const displays = toDisplays(screens, 1);

    // Assert
    expect(displays).toEqual([{ id: 1, name: 'Built-in', isMain: true }, { id: 7, name: 'Display 2', isMain: false }]);
  });
});

describe('pickerEntries', () => {
  const displays = toDisplays([laptop, projector], 1);

  it('lists Automatic naming where the window lands, then every display with (main) on the primary', () => {
    // Act
    const audience = pickerEntries(displays, undefined, 'audience');
    const presenter = pickerEntries(displays, undefined, 'presenter');

    // Assert
    expect(audience.map((e) => e.label)).toEqual(['Automatic (Projector)', 'Built-in (main)', 'Projector']);
    expect(presenter[0]!.label).toBe('Automatic (Built-in)');
    expect(audience.map((e) => e.checked)).toEqual([true, false, false]);
  });

  it('checks the chosen display, found by name when its id changed', () => {
    // Act
    const entries = pickerEntries(displays, { id: 99, name: 'Projector' }, 'audience');

    // Assert
    expect(entries.map((e) => e.checked)).toEqual([false, false, true]);
    expect(entries).toHaveLength(3);
  });

  it('keeps a remembered display that is gone, marked not connected', () => {
    // Act
    const entries = pickerEntries(displays, { id: 5, name: 'Studio Display' }, 'presenter');

    // Assert
    expect(entries.at(-1)).toEqual({ label: 'Studio Display (not connected)', choice: { id: 5, name: 'Studio Display' }, checked: true });
    expect(entries[0]!.checked).toBe(false);
  });

  it('offers plain Automatic when no display is reported', () => {
    expect(pickerEntries([], undefined, 'audience')).toEqual([{ label: 'Automatic', choice: null, checked: true }]);
  });
});

describe('presentFrames', () => {
  it('covers the audience display and fills the presenter work area on separate displays', () => {
    // Act
    const f = presentFrames([laptop, projector], { audience: 1, presenter: 0 });

    // Assert
    expect(f).toEqual({ audience: projector.bounds, presenter: laptop.workArea, shared: false });
  });

  it('insets the presenter window 60 by 40 when both share a display', () => {
    // Act
    const f = presentFrames([laptop], { audience: 0, presenter: 0 });

    // Assert
    expect(f.shared).toBe(true);
    expect(f.presenter).toEqual({ x: 60, y: 72, width: 1800, height: 968 });
  });

  it('falls back to default frames without a placement', () => {
    expect(presentFrames([], undefined)).toBe(FALLBACK_FRAMES);
  });
});

describe('display choices', () => {
  it('remembers and recalls a choice under the Mac keys', () => {
    // Arrange
    const store = memoryStore();

    // Act
    rememberChoice(store, 'audience', { id: 3, name: 'Projector' });

    // Assert
    expect(store.snapshot()).toEqual({ [CHOICE_KEYS.audience]: { id: 3, name: 'Projector' } });
    expect(recallChoice(store, 'audience')).toEqual({ id: 3, name: 'Projector' });
  });

  it('forgets a choice set back to Automatic and treats bad data as Automatic', () => {
    // Arrange
    const store = memoryStore({ [CHOICE_KEYS.presenter]: 'garbage', [CHOICE_KEYS.audience]: { id: 1, name: 'A' } });

    // Act
    rememberChoice(store, 'audience', undefined);

    // Assert
    expect(recallChoice(store, 'audience')).toBeUndefined();
    expect(recallChoice(store, 'presenter')).toBeUndefined();
  });
});
