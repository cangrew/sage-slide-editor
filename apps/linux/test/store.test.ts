import { describe, expect, it } from 'vitest';
import { ELEMENT_ID } from '@sage/app-core/build-protocol';
import { MAX_CANVAS_ITEMS } from '@sage/app-core/inspector-canvas';
import { Store } from '../src/main/state/store.ts';
import { commandSchema } from '../src/shared/commands.ts';
import { emptyEditing, initialState, selectedIds, type EditingState } from '../src/shared/state.ts';
import { initialLayers } from '../src/shared/state/layers.ts';
import { initialAnimations } from '../src/shared/state/animations.ts';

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

describe('the layers slice', () => {
  it('starts empty: no chapter, no rows, nothing hidden', () => {
    expect(initialLayers).toEqual({ chapter: null, rows: [], hidden: [], renameRequest: null });
    expect(initialState.layers).toBe(initialLayers);
  });
});

describe('layers commands', () => {
  it.each([
    { type: 'layers.refresh' },
    { type: 'layers.select', id: 'fifty-n' },
    { type: 'layers.select', id: 'src1', additive: true },
    { type: 'layers.toggleHidden', id: 'stations' },
  ])('accepts %j', (cmd) => {
    expect(commandSchema.safeParse(cmd).success).toBe(true);
  });

  it.each([
    { type: 'layers.select' },
    { type: 'layers.select', id: '' },
    { type: 'layers.select', id: 'a b' },
    { type: 'layers.select', id: '#c4' },
    { type: 'layers.select', id: 'x'.repeat(129) },
    { type: 'layers.select', id: 'a', additive: 'yes' },
    { type: 'layers.toggleHidden' },
    { type: 'layers.toggleHidden', id: 7 },
    { type: 'layers.toggleHidden', id: '1a' },
  ])('rejects %j', (cmd) => {
    expect(commandSchema.safeParse(cmd).success).toBe(false);
  });

  it('layers.rename carries an id and a name, and no attribute name', () => {
    const r = commandSchema.safeParse({ type: 'layers.rename', id: 'fifty-n', name: 'Fifty', attr: 'onclick' });
    expect(r.success && r.data).toStrictEqual({ type: 'layers.rename', id: 'fifty-n', name: 'Fifty' });
    expect(commandSchema.safeParse({ type: 'layers.rename', id: 'fifty-n' }).success).toBe(false);
    expect(commandSchema.safeParse({ type: 'layers.rename', id: 'fifty-n', name: 'x'.repeat(1001) }).success).toBe(false);
  });

  it.each(['a', 'x'.repeat(128), 'x'.repeat(129), '_a-1', '1a', 'g1>div.t'])(
    'follows the build protocol element id rule for %s',
    (id) => {
      expect(commandSchema.safeParse({ type: 'layers.select', id }).success).toBe(ELEMENT_ID.test(id));
    },
  );
});
describe('animations slice and commands', () => {
  it('starts with an empty catalog, no status and nothing previewing', () => {
    expect(initialState.animations).toEqual(initialAnimations);
    expect(initialAnimations).toEqual({ catalog: [], selectedId: null, loading: false, status: null, previewing: null, shown: 0 });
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
