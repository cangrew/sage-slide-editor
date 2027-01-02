import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/state/store.ts';
import { initialState } from '../src/shared/state.ts';
import { initialAnimations } from '../src/shared/state/animations.ts';
import { commandSchema } from '../src/shared/commands.ts';

describe('Store', () => {
  it('replaces state immutably and coalesces notifications into one per microtask', async () => {
    const s = new Store({ a: { x: 1, y: 2 }, b: 'b' });
    const before = s.state;
    const seen: unknown[] = [];
    s.subscribe((v) => seen.push(v));
    s.patch('a', { x: 5 });
    s.set('b', 'c');
    expect(before).toEqual({ a: { x: 1, y: 2 }, b: 'b' });
    expect(s.state).toEqual({ a: { x: 5, y: 2 }, b: 'c' });
    expect(seen).toEqual([]);
    await Promise.resolve();
    expect(seen).toEqual([{ a: { x: 5, y: 2 }, b: 'c' }]);
  });

  it('an update that returns the same object notifies nobody', async () => {
    const s = new Store({ n: 1 });
    let calls = 0;
    s.subscribe(() => calls++);
    s.update((v) => v);
    s.set('n', 1);
    await Promise.resolve();
    expect(calls).toBe(0);
  });

  it('flush delivers at once and unsubscribe stops delivery', () => {
    const s = new Store({ n: 1 });
    const seen: number[] = [];
    const off = s.subscribe((v) => seen.push(v.n));
    s.set('n', 2);
    s.flush();
    off();
    s.set('n', 3);
    s.flush();
    expect(seen).toEqual([2]);
  });
});

describe('animations slice and commands', () => {
  it('starts with an empty catalog, no status and nothing previewing or edited', () => {
    expect(initialState.animations).toEqual(initialAnimations);
    expect(initialAnimations).toEqual({ catalog: [], selectedId: null, loading: false, status: null, previewing: null, shown: 0, editor: null, gallery: false });
  });

  it('accepts the animations commands', () => {
    expect(commandSchema.safeParse({ type: 'animations.show' }).success).toBe(true);
    expect(commandSchema.safeParse({ type: 'animations.reload' }).success).toBe(true);
    expect(commandSchema.safeParse({ type: 'animations.select', id: 'fly-in' }).success).toBe(true);
    expect(commandSchema.safeParse({ type: 'animations.select', id: null }).success).toBe(true);
  });

  it('refuses malformed animations commands', () => {
    expect(commandSchema.safeParse({ type: 'animations.unknown' }).success).toBe(false);
    expect(commandSchema.safeParse({ type: 'animations.select', id: '' }).success).toBe(false);
    expect(commandSchema.safeParse({ type: 'animations.select' }).success).toBe(false);
  });
});
