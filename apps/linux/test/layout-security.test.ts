// D9.1: hostile layout payloads from the canvas page reach the editing, layers and group
// controllers; each is dropped with no edit performed, and the valid baseline still applies.
import { describe, expect, it } from 'vitest';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { GroupController } from '../src/main/layout/group-controller.ts';
import { MAX_LAYER_ROWS, parseLayersSnapshot } from '../src/main/layout/layers-controller.ts';
import { Store } from '../src/main/state/store.ts';
import { initialState, type AppState } from '../src/shared/state.ts';
import { editingHarness, item, settle } from './helpers/editing-harness.ts';

const canvas = (m: Record<string, unknown>) => ({ kind: 'canvas', ...m });

describe('the editing controller with hostile messages', () => {
  const two = [{ id: 'need1', left: 1, top: 2 }, { id: 'need2', left: 3, top: 4 }];
  const setup = () => {
    const h = editingHarness({ items: [item('need1', { rotatable: true }), item('need2')], primary: 'need1' });
    h.store.patch('editing', { selection: item('need1', { rotatable: true }), multi: [item('need1'), item('need2')] });
    return h;
  };

  it.each([
    ['an oversized set', { type: 'moveMany', items: Array.from({ length: 501 }, (_, i) => ({ id: `o${i}`, left: 0, top: 0 })) }],
    ['a NaN', { type: 'resizeMany', items: two.map((i) => ({ ...i, width: NaN, height: 1 })) }],
    ['an Infinity', { type: 'rotateMany', items: two.map((i) => ({ ...i, left: Infinity, rotate: 0 })) }],
    ['a duplicate id', { type: 'moveMany', items: [two[0], two[0]] }],
    ['an address', { type: 'moveMany', items: [two[0], { ...two[1], id: 'card>div.t' }] }],
    ['a rotate past 360', { type: 'rotateMany', items: two.map((i) => ({ ...i, rotate: 400 })) }],
    ['a rotate of a set member', { type: 'rotate', id: 'need1', rotate: 45 }],
    ['a rotate of an unselected object', { type: 'rotate', id: 'evil', rotate: 45 }],
    ['a foreign-id moveMany', { type: 'moveMany', items: [two[0], { ...two[1], id: 'evil' }] }],
    ['a foreign-id rotateMany', { type: 'rotateMany', items: [{ ...two[1], rotate: 45 }, { id: 'evil', left: 1, top: 1, rotate: 90 }] }],
    ['a resizeMany of no selected object', { type: 'resizeMany', items: [{ id: 'evil', left: 0, top: 0, width: 1, height: 1 }] }],
  ])('performs nothing for %s', async (_name, msg) => {
    const h = setup();
    h.ctl.canvasMessage(canvas(msg));
    await settle();
    expect(h.ops).toEqual([]);
  });

  it('drops a one-item rotateMany or a moveMany with nothing selected', async () => {
    const h = setup();
    h.store.patch('editing', { selection: item('need1', { rotatable: true }), multi: [] });
    h.ctl.canvasMessage(canvas({ type: 'rotateMany', items: [{ ...two[0], rotate: 45 }] }));
    h.store.patch('editing', { selection: null });
    h.ctl.canvasMessage(canvas({ type: 'moveMany', items: two }));
    await settle();
    expect(h.ops).toEqual([]);
  });

  it('applies the valid baseline of a batch and of a lone rotatable rotate', async () => {
    const h = setup();
    h.ctl.canvasMessage(canvas({ type: 'moveMany', items: two }));
    await settle();
    h.store.patch('editing', { selection: item('need1', { rotatable: true }), multi: [] });
    h.ctl.canvasMessage(canvas({ type: 'rotate', id: 'evil', rotate: 45 })); // not the selection: dropped
    await settle();
    expect(h.ops.map((o) => o.op)).toEqual(['batch']);
    h.ctl.canvasMessage(canvas({ type: 'rotate', id: 'need1', rotate: 45 }));
    h.store.patch('editing', { selection: item('need2', { rotatable: false }) });
    h.ctl.canvasMessage(canvas({ type: 'rotate', id: 'need2', rotate: 45 })); // not rotatable: dropped
    await settle();
    expect(h.ops.map((o) => o.op)).toEqual(['batch', 'setStyle']);
    expect(h.ops[1]).toMatchObject({ args: { id: 'need1' } });
  });

  it('drops a place with an unknown kind, a non-finite box or another armed tool', () => {
    const h = setup();
    const placed: unknown[] = [];
    h.ctl.onPlace((p) => placed.push(p));
    const box = { left: 1, top: 2, width: 3, height: 4 };
    h.store.patch('editing', { tool: 'box' });
    for (const bad of [{ tool: 'script', box }, { tool: 'box', box: { ...box, left: NaN } }, { tool: 'ellipse', box }, { tool: 'arrow', x1: 0, y1: 0, x2: Infinity, y2: 0 }]) {
      h.ctl.canvasMessage(canvas({ type: 'place', root: 's1', ...bad }));
    }
    h.ctl.canvasMessage(canvas({ type: 'tool', tool: 'script' }));
    expect([placed, h.store.state.editing.tool]).toEqual([[], 'box']);
    h.ctl.canvasMessage(canvas({ type: 'place', tool: 'box', root: 's1', box }));
    expect(placed).toEqual([{ type: 'place', tool: 'box', root: 's1', box }]);
  });
});

describe('hostile layers snapshots', () => {
  const row = (id: string, extra: Record<string, unknown> = {}) =>
    ({ id, parent: null, tag: 'div', kind: 'box', name: null, snippet: '', made: null, locked: false, z: null, positioned: true, root: 'c4', bits: '1', ...extra });
  const snap = (rows: unknown[]) => ({ times: [0], rows });

  it('keeps the valid baseline and leaves out a row with a bad id', () => {
    expect(parseLayersSnapshot(snap([row('c4'), row('src1', { made: 'claude' })]), 1)?.map((o) => o.id)).toEqual(['c4', 'src1']);
    expect(parseLayersSnapshot(snap([row('c4'), row('bad id"><script>'), row('c5', { root: 'bad root' })]), 1)?.map((o) => o.id)).toEqual(['c4']);
    expect(parseLayersSnapshot(snap([row('c4', { parent: 'a>b' })]), 1)?.[0]?.parent).toBeNull();
    expect(parseLayersSnapshot(snap(Array.from({ length: MAX_LAYER_ROWS }, (_, i) => row(`r${i}`))), 1)).toHaveLength(MAX_LAYER_ROWS);
  });

  it.each([
    ['over the row cap', snap(Array.from({ length: MAX_LAYER_ROWS + 1 }, (_, i) => row(`r${i}`)))],
    ['a long name', snap([row('c4', { name: 'n'.repeat(121) })])],
    ['a long snippet', snap([row('c4', { snippet: 's'.repeat(121) })])],
    ['a long tag', snap([row('c4', { tag: 'x'.repeat(41) })])],
    ['a long id', snap([row('x'.repeat(257))])],
    ['a made value other than app or claude', snap([row('c4', { made: 'user' })])],
    ['a non-finite z', snap([row('c4', { z: Infinity })])],
    ['bits for another count', snap([row('c4', { bits: '11' })])],
    ['no rows', { times: [0] }],
  ])('drops a snapshot with %s', (_name, raw) => {
    expect(parseLayersSnapshot(raw, 1)).toBeNull();
  });
});

describe('a hostile planGroup result', () => {
  const PLAN = { ok: true, ids: ['need1', 'need2'], box: { left: 0, top: 0, width: 10, height: 10 }, children: { need1: { left: 0, top: 0 }, need2: { left: 5, top: 0 } } };
  const group = async (plan: unknown) => {
    const store = new Store<AppState>({ ...initialState, editing: { ...initialState.editing, canEdit: true, selection: item('need1'), multi: [item('need1'), item('need2')] } });
    const applied: EditOp[] = [];
    const ctl = new GroupController({
      store, editable: () => true, activeRoot: async () => 'c5', planGroup: async () => plan, planUngroup: async () => plan,
      composeId: async () => ({ ids: ['c5-x-group-0001'] }), apply: async (op) => { applied.push(op); return { ok: true } as never; },
      selectAfterReload: () => () => {},
    });
    await ctl.group();
    return applied;
  };

  it('sends the valid baseline and drops foreign ids or non-finite numbers', async () => {
    expect(await group(PLAN)).toHaveLength(1);
    for (const bad of [
      { ...PLAN, ids: ['need1', 'evil'], children: { need1: PLAN.children.need1, evil: PLAN.children.need2 } },
      { ...PLAN, ids: ['need1', 'need2', 'need3'] },
      { ...PLAN, ids: ['need1', 'need1'] },
      { ...PLAN, box: { ...PLAN.box, width: NaN } },
      { ...PLAN, children: { ...PLAN.children, need2: { left: Infinity, top: 0 } } },
    ]) expect(await group(bad)).toEqual([]);
  });
});
