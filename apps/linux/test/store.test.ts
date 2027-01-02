import { describe, expect, it } from 'vitest';
import { MAX_CANVAS_ITEMS } from '@sage/app-core/inspector-canvas';
import { Store } from '../src/main/state/store.ts';
import { emptyEditing, initialState, selectedIds, type EditingState } from '../src/shared/state.ts';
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
  it('starts with an empty catalog, no status and nothing previewing', () => {
    expect(initialState.animations).toEqual(initialAnimations);
    expect(initialAnimations).toEqual({ catalog: [], selectedId: null, loading: false, status: null, previewing: null, shown: 0, gallery: false, painter: null });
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

describe('the editing slice', () => {
  const sel = { id: 'a', tag: 'div', left: 0, top: 0, width: 1, height: 1, fontSize: 16, movable: true, editable: false };
  const item = (id: string) => ({ ...sel, id });

  it('starts with no multi-selection and no selected ids', () => {
    expect(emptyEditing.multi).toEqual([]);
    expect(selectedIds(emptyEditing)).toEqual([]);
  });

  it('selectedIds is the set when two or more are selected, else the one selection', () => {
    const one: EditingState = { ...emptyEditing, selection: sel };
    expect(selectedIds(one)).toEqual(['a']);
    expect(selectedIds({ ...one, multi: [item('b'), item('a')] })).toEqual(['b', 'a']);
  });
});

describe('canvas.selectMany', () => {
  it.each([
    { type: 'canvas.selectMany', ids: ['a', 'b'] },
    { type: 'canvas.selectMany', ids: [] },
  ])('accepts $ids', (cmd) => {
    expect(commandSchema.safeParse(cmd).success).toBe(true);
  });

  it.each([
    { type: 'canvas.selectMany' },
    { type: 'canvas.selectMany', ids: 'a' },
    { type: 'canvas.selectMany', ids: [''] },
    { type: 'canvas.selectMany', ids: [1] },
    { type: 'canvas.selectMany', ids: Array.from({ length: MAX_CANVAS_ITEMS + 1 }, (_, i) => `o${i}`) },
  ])('rejects %j', (cmd) => {
    expect(commandSchema.safeParse(cmd).success).toBe(false);
  });
});
