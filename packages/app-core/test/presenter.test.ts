import { describe, expect, it, vi } from 'vitest';
import { PresenterState, presenterKeyForDOMKey } from '../src/presenter.ts';
import type { Hold } from '../src/talk-folder.ts';

const hold = (index: number, at: number, label: string, notes: string): Hold => ({ index, at, label, backup: false, notes });
const holds = [hold(1, 5, 'Title', 'Thank you.'), hold(2, 13.5, 'Fifteen years', 'One line.'), hold(3, 20.5, 'Measured', 'Benchmarks.')];
const t0 = 1_000_000;
const sec = (s: number) => t0 + s * 1000;

describe('presenter state', () => {
  it('idle ignores keys', () => {
    const s = new PresenterState(holds, 21);
    expect(s.press('space', t0)).toBeUndefined();
    expect(s.end(t0)).toStrictEqual([]);
    expect(s.isRunning).toBe(false);
  });

  it('present starts with the clock stopped until the first advance', () => {
    const s = new PresenterState(holds, 21);
    expect(s.start('present', 0, t0)).toStrictEqual([{ kind: 'seek', at: 0 }]);
    expect(s.mode).toBe('present');
    expect(s.elapsed(sec(30))).toBe(0);
    expect(s.press('space', sec(10))).toStrictEqual([{ kind: 'next' }]);
    expect(s.elapsed(sec(40))).toBe(30);
    expect(s.remaining(sec(40))).toBe(-9);
    // A second advance does not restart the clock.
    s.press('right', sec(20));
    expect(s.state.clockStart).toBe(sec(10));
  });

  it('rehearse starts the clock and plays through', () => {
    const s = new PresenterState(holds, 21);
    expect(s.start('rehearse', 3, t0)).toStrictEqual([{ kind: 'seek', at: 3 }, { kind: 'playThrough' }]);
    expect(s.elapsed(sec(5))).toBe(5);
  });

  it('keys map to film commands', () => {
    const s = new PresenterState(holds, 21);
    s.start('present', 0, t0);
    expect(s.press('left', t0)).toStrictEqual([{ kind: 'previous' }]);
    expect(s.press('enter', t0)).toStrictEqual([{ kind: 'playThrough' }]);
    expect(s.state.clockStart).toBe(t0); // Enter also starts the talk
    expect(s.press('escape', sec(60))).toStrictEqual([{ kind: 'close' }]);
    expect(s.state.phase).toStrictEqual({ kind: 'ended' });
    expect(s.mode).toBeUndefined();
    expect(s.elapsed(sec(999))).toBe(60); // the clock stops at the end
    expect(s.press('space', t0)).toBeUndefined();
  });

  it('notes follow the hold being talked to', () => {
    const s = new PresenterState(holds, 21);
    s.start('present', 0, t0);
    s.update(0, false);
    expect(s.currentHold).toBeUndefined();
    expect(s.nextLabel).toBe('Title');
    expect(s.notes).toBe('');
    s.update(2, true); // playing toward hold 1
    expect(s.notes).toBe('Thank you.');
    expect(s.nextLabel).toBe('Fifteen years');
    s.update(5, false); // holding at hold 1
    expect(s.notes).toBe('Thank you.');
    expect(s.positionLabel).toBe('hold 1 / 3 · 0:05');
    s.update(13.5, false);
    expect(s.notes).toBe('One line.');
    s.update(20.5, false);
    expect(s.nextHold).toBeUndefined();
    expect(s.nextLabel).toBe('End');
  });

  it('an unlabelled next hold is named by its number', () => {
    const s = new PresenterState([hold(1, 5, '', ''), hold(2, 9, '', '')], 21);
    s.update(5, false);
    expect(s.nextLabel).toBe('Hold 2');
  });

  it('the target defaults to the duration and follows rebuilds', () => {
    const s = new PresenterState(holds, 21);
    expect(s.state.target).toBe(21);
    s.replaceHolds(holds, 30);
    expect(s.state.target).toBe(30);
    const fixed = new PresenterState(holds, 21, 900);
    fixed.replaceHolds(holds, 30);
    expect(fixed.state.target).toBe(900);
    fixed.setTarget(60);
    expect(fixed.state.target).toBe(60);
  });

  it('formats and key names', () => {
    expect(PresenterState.formatSigned(65)).toBe('1:05');
    expect(PresenterState.formatSigned(-9)).toBe('-0:09');
    expect(PresenterState.formatSigned(-0.5)).toBe('-0:01');
    expect(presenterKeyForDOMKey(' ')).toBe('space');
    expect(presenterKeyForDOMKey('ArrowLeft')).toBe('left');
    expect(presenterKeyForDOMKey('PageUp')).toBe('left');
    expect(presenterKeyForDOMKey('ArrowRight')).toBe('right');
    expect(presenterKeyForDOMKey('PageDown')).toBe('right');
    expect(presenterKeyForDOMKey('Enter')).toBe('enter');
    expect(presenterKeyForDOMKey('Escape')).toBe('escape');
    expect(presenterKeyForDOMKey('x')).toBeUndefined();
  });

  it('notifies subscribers with a new snapshot, and stops after unsubscribe', () => {
    const s = new PresenterState(holds, 21);
    const listener = vi.fn();
    const before = s.state;
    const off = s.subscribe(listener);
    s.update(3, true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(s.state).not.toBe(before);
    expect(before.t).toBe(0);
    off();
    s.update(4, true);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
