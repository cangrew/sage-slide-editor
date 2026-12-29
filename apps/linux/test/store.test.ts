import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/state/store.ts';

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
