import { describe, expect, it } from 'vitest';
import { PresenterState } from '@sage/app-core/presenter';
import type { Hold } from '@sage/app-core/talk-folder';
import { presentView, type PresentViewInput } from '../src/main/present/present-view.ts';
import { presentingKey, type KeyInput } from '../src/main/present/keys.ts';
import { presenterClocks, WARN_SECONDS } from '../src/renderer/src/present/clock.ts';

const holds: Hold[] = [
  { index: 1, at: 5, label: 'Title', backup: false, notes: 'Hello.' },
  { index: 2, at: 10, label: '', backup: false },
  { index: 3, at: 20, label: 'Last', backup: false, notes: 'Bye.' },
];

const input = (presenter: PresenterState, extra: Partial<PresentViewInput> = {}): PresentViewInput => ({
  presenter, mirrorURL: 'sage-film://f/index.html?t=5', displays: [], audienceChoice: undefined, presenterChoice: undefined,
  placement: undefined, thumbnail: () => undefined, ...extra,
});

describe('presentView', () => {
  it('shows the placeholder strings before presenting', () => {
    // Arrange
    const p = new PresenterState(holds, 30);
    p.update(0, false);

    // Act
    const v = presentView(input(p));

    // Assert
    expect(v.running).toBe(false);
    expect(v.currentTitle).toBe('Press Space to begin');
    expect(v.notes).toBe('');
    expect(v.nextLabel).toBe('Title');
  });

  it('shows the reached hold, its notes and the next hold titled "Hold n" when it has no label', () => {
    // Arrange
    const p = new PresenterState(holds, 30);
    p.start('present', 5, 1000);

    // Act
    const v = presentView(input(p, { thumbnail: (h) => (h.index === 2 ? 'sage-film://thumbs/2.png' : undefined) }));

    // Assert
    expect(v).toMatchObject({ running: true, mode: 'present', currentTitle: 'Title', notes: 'Hello.', clockStart: null, target: 30 });
    expect(v.next).toEqual({ index: 2, title: 'Hold 2', thumbnail: 'sage-film://thumbs/2.png' });
    expect(v.positionLabel).toBe('hold 1 / 3 · 0:05');
  });

  it('reaches the end of the talk with no next hold', () => {
    // Arrange
    const p = new PresenterState(holds, 30);
    p.start('rehearse', 20, 1000);

    // Act
    const v = presentView(input(p, { placement: { audience: 0, presenter: 0 } }));

    // Assert
    expect(v.next).toBeNull();
    expect(v.nextLabel).toBe('End');
    expect(v.clockStart).toBe(1000);
    expect(v.placement).toEqual({ audience: 0, presenter: 0 });
  });
});

describe('presentingKey', () => {
  const key = (k: string, mods: Partial<KeyInput> = {}): KeyInput => ({ type: 'keyDown', key: k, code: '', control: false, alt: false, meta: false, ...mods });

  it.each([[' ', 'space'], ['ArrowRight', 'right'], ['PageDown', 'right'], ['ArrowLeft', 'left'], ['PageUp', 'left'], ['Enter', 'enter'], ['Escape', 'escape']])(
    'maps %j to %s', (k, want) => {
      expect(presentingKey(key(k))).toBe(want);
    });

  it('ignores keys with Ctrl, Alt or Meta, key releases and other keys', () => {
    expect(presentingKey(key('ArrowRight', { control: true }))).toBeUndefined();
    expect(presentingKey(key(' ', { alt: true }))).toBeUndefined();
    expect(presentingKey(key('Escape', { meta: true }))).toBeUndefined();
    expect(presentingKey(key('ArrowRight', { type: 'keyUp' }))).toBeUndefined();
    expect(presentingKey(key('a'))).toBeUndefined();
  });

  it('reads Ctrl+Alt+` as switching the front window', () => {
    expect(presentingKey(key('`', { code: 'Backquote', control: true, alt: true }))).toBe('toggleFront');
    expect(presentingKey(key('`', { code: 'Backquote', control: true }))).toBeUndefined();
  });
});

describe('presenterClocks', () => {
  it('waits at zero until the clock starts', () => {
    expect(presenterClocks({ clockStart: null, endedAt: null, target: 300 }, 5000)).toEqual({ elapsed: '0:00', remaining: '5:00 of 5:00', tone: 'normal' });
  });

  it('turns orange under a minute left and red, signed, once over', () => {
    // Arrange
    const p = { clockStart: 0, endedAt: null, target: 120 };

    // Act
    const warn = presenterClocks(p, (120 - WARN_SECONDS + 1) * 1000);
    const over = presenterClocks(p, 132_500);

    // Assert
    expect(warn.tone).toBe('warn');
    expect(over).toEqual({ elapsed: '2:12', remaining: '-0:13 of 2:00', tone: 'over' });
  });

  it('stops counting when presenting ended', () => {
    expect(presenterClocks({ clockStart: 0, endedAt: 10_000, target: 60 }, 999_000).elapsed).toBe('0:10');
  });
});
