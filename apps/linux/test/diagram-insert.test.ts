// Insert > Shape in Drawing: the entered drawing's insert context, a fresh id from talk.compose,
// the shape template (made app) as one insertSvgElement, then the new part selected in the scope.
import { describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';

vi.mock('electron', () => ({ Menu: {} }));

const { commandSchema } = await import('../src/shared/commands.ts');
const { initialState } = await import('../src/shared/state.ts');
const { Store } = await import('../src/main/state/store.ts');
const { insertShape, NO_SCOPE_STATUS, STALE_PLACE_STATUS } = await import('../src/main/diagram/install.ts');
const { diagramMenu } = await import('../src/main/diagram/menu.ts');
const { EditingController, SVG_TEXT_STATUS } = await import('../src/main/canvas/editing-controller.ts');
const { SHAPE_KINDS } = await import('../src/shared/commands/diagram.ts');
type AppState = typeof initialState;
type Deps = Parameters<typeof insertShape>[0];

const INFO = { scope: 'need1>svg', parent: 'need1>svg>g', centre: { x: 80, y: 55 }, scale: 0.5 };

/** Deps that record what the insert asked for; `info` is what the canvas reports. */
function rig(info: typeof INFO | null = INFO) {
  const store = new Store<AppState>({ ...initialState, editing: { ...initialState.editing, canEdit: true, scope: info?.scope ?? null } });
  const composed: unknown[] = [], applied: unknown[] = [], selected: unknown[] = [];
  const deps: Deps = {
    store, editable: () => true, diagramInfo: async () => info,
    freshId: async (root, kind) => { composed.push({ root, kind }); return `${root}-x-${kind}-00aa`; },
    apply: async (op) => { applied.push(op); return { ok: true } as Awaited<ReturnType<Deps['apply']>>; },
    selectInScope: async (id, scope, editText) => { selected.push({ id, scope, editText }); },
  };
  return { deps, store, composed, applied, selected };
}

describe('diagram.insertShape', () => {
  it('accepts each shape kind and refuses others', () => {
    for (const kind of SHAPE_KINDS) {
      expect(commandSchema.safeParse({ type: 'diagram.insertShape', kind }).success).toBe(true);
    }
    expect(commandSchema.safeParse({ type: 'diagram.insertShape', kind: 'script' }).success).toBe(false);
  });

  it('maps a rectangle to one insertSvgElement at the centre, made by the app, then selects it in the scope', async () => {
    const r = rig();
    expect(await insertShape(r.deps, 'rect')).toBe(true);
    expect(r.composed).toEqual([{ root: 'need1', kind: 'box' }]);
    expect(r.applied).toEqual([{
      op: 'insertSvgElement',
      args: {
        parent: 'need1>svg>g', tag: 'rect',
        attrs: { id: 'need1-x-box-00aa', x: 40, y: 30, width: 80, height: 50, fill: 'none', stroke: 'currentColor', 'stroke-width': 1, 'data-made': 'app' },
      },
    }]);
    expect(r.selected).toEqual([{ id: 'need1-x-box-00aa', scope: 'need1>svg', editText: false }]);
  });

  it('takes the compose kind, tag and paint for each shape, and asks a text to start editing', async () => {
    const kinds = { roundRect: ['box', 'rect'], ellipse: ['ellipse', 'ellipse'], line: ['arrow', 'line'], arrow: ['arrow', 'path'], text: ['text', 'text'] } as const;
    for (const [shape, [kind, tag]] of Object.entries(kinds)) {
      const r = rig();
      r.store.patch('editing', { selection: { id: 'need1>svg>rect', svg: { paint: { fill: '#ffd60a', stroke: 'var(--ink)', strokeWidth: 3 } } } as AppState['editing']['selection'] });
      await insertShape(r.deps, shape as keyof typeof kinds);
      const op = r.applied[0] as { args: { tag: string; attrs: Record<string, unknown>; text?: string } };
      expect(r.composed).toEqual([{ root: 'need1', kind }]);
      expect(op.args.tag).toBe(tag);
      expect(op.args.attrs['stroke-width'] ?? 3).toBe(3);
      expect(op.args.attrs.stroke ?? op.args.attrs.fill).toMatch(/^(var\(--ink\)|#ffd60a)$/); // a var() paint stays in attrs for core
      expect(r.selected).toEqual([{ id: `need1-x-${kind}-00aa`, scope: 'need1>svg', editText: shape === 'text' }]);
    }
  });

  it('keeps the default stroke at 2 stage px and the font size unrounded in a scaled drawing', async () => {
    const attrsAt = async (scale: number, kind: 'rect' | 'text') => {
      const r = rig({ ...INFO, scale });
      await insertShape(r.deps, kind);
      return (r.applied[0] as { args: { attrs: Record<string, unknown> } }).args.attrs;
    };
    expect((await attrsAt(0.1, 'rect'))['stroke-width']).toBe(0.2);
    expect((await attrsAt(0.002, 'rect'))['stroke-width']).toBe(0.01);
    expect((await attrsAt(0.1, 'text'))['font-size']).toBe(3.2);
    expect((await attrsAt(0.002, 'text'))['font-size']).toBe(1); // shapeTemplate's smallest font size
  });

  it('says to enter a drawing, and asks nothing more, outside a scope', async () => {
    const r = rig(null);
    expect(await insertShape(r.deps, 'ellipse')).toBe(false);
    expect(r.store.state.status).toBe(NO_SCOPE_STATUS);
    expect([r.composed, r.applied, r.selected]).toEqual([[], [], []]);
  });

  it('selects nothing when the edit fails, and shows a compose refusal as an error', async () => {
    const r = rig();
    expect(await insertShape({ ...r.deps, apply: async () => undefined }, 'rect')).toBe(false);
    expect(await insertShape({ ...r.deps, freshId: async () => { throw new Error('bad root id'); } }, 'rect')).toBe(false);
    expect([r.selected, r.store.state.error]).toEqual([[], 'Could not insert the shape: bad root id']);
  });

  it('inserts but arms no select when the rebuild fails', async () => {
    const r = rig();
    expect(await insertShape({ ...r.deps, apply: async () => ({ ok: false }) as Awaited<ReturnType<Deps['apply']>> }, 'rect')).toBe(true);
    expect(r.selected).toEqual([]);
  });

  it('places a drawn shape at its user-unit box in the parent the canvas chose (C4.7)', async () => {
    const geometry = async (kind: 'rect' | 'line', box: { x: number; y: number; width: number; height: number }) => {
      const r = rig();
      await insertShape(r.deps, kind, { scope: 'need1>svg', parent: 'need1>svg', box });
      const { parent, attrs } = (r.applied[0] as { args: { parent: string; attrs: Record<string, unknown> } }).args;
      const keys = kind === 'rect' ? ['x', 'y', 'width', 'height'] : ['x1', 'y1', 'x2', 'y2'];
      return [parent, ...keys.map((k) => attrs[k])];
    };
    expect(await geometry('rect', { x: 10, y: 5, width: 50, height: 25 })).toEqual(['need1>svg', 10, 5, 50, 25]);
    expect(await geometry('line', { x: 60, y: 30, width: -50, height: -25 })).toEqual(['need1>svg', 60, 30, 10, 5]);
    // a click draws nothing: the default size (160 x 100 stage px at half a unit each) from the press
    expect(await geometry('rect', { x: 10, y: 5, width: 0, height: 0 })).toEqual(['need1>svg', 10, 5, 80, 50]);
    expect(await geometry('line', { x: 10, y: 5, width: 0, height: 0 })).toEqual(['need1>svg', 10, 5, 90, 5]);
  });

  it('refuses a drawn shape whose scope or parent is not the entered drawing (C4.7 review)', async () => {
    const box = { x: 0, y: 0, width: 10, height: 10 };
    for (const placed of [
      { scope: 'other>svg', parent: 'other>svg', box },
      { scope: 'need1>svg', parent: 'other>svg', box },
      { scope: 'need1>svg', parent: 'need1>svgx', box },
    ]) {
      const r = rig();
      expect(await insertShape(r.deps, 'rect', placed)).toBe(false);
      expect(r.applied).toEqual([]);
      expect(r.store.state.status).toBe(STALE_PLACE_STATUS);
    }
    const r = rig();
    expect(await insertShape(r.deps, 'rect', { scope: 'need1>svg', parent: 'need1>svg>g>g', box })).toBe(true);
  });
});

const part = { id: 'need1-x-text-00aa', tag: 'text', left: 0, top: 0, width: 4, height: 2, fontSize: 16, movable: false, editable: true };
/** A controller over a fake overlay whose pick misses (the part is not on the page yet) unless `onPage`. */
function editing({ canBeginText = true, onPage = false } = {}) {
  const store = new Store<AppState>({ ...initialState, editing: { ...initialState.editing, canEdit: true } });
  const calls: unknown[][] = [];
  const bridge = {
    pick: async () => (onPage ? { object: part, scope: 'need1>svg' } : null),
    enable: async (...a: unknown[]) => { calls.push(['enable', ...a]); return a[1] === part.id ? { object: part, scope: 'need1>svg' } : null; },
    beginText: async (id: string) => { calls.push(['beginText', id]); return canBeginText; },
  };
  const canvas = { overlay: bridge, reload: () => { calls.push(['reload']); } };
  const opts = { store, sidecar: { current: undefined }, canvas, script: () => 'canvas.js', nativeUndo: () => {} };
  const ctl = new EditingController(opts as unknown as ConstructorParameters<typeof EditingController>[0]);
  return { store, ctl, bridge, calls };
}

describe('EditingController.selectInScope', () => {
  it('selects a missed part in its scope on the next reload only, and starts its text', async () => {
    const e = editing();
    await e.ctl.selectInScope(part.id, 'need1>svg', true);
    expect(e.calls).toEqual([]);
    e.ctl.booted(e.bridge as never);
    await vi.waitFor(() => expect(e.calls).toEqual([['enable', 'canvas.js', part.id, 'need1>svg'], ['beginText', part.id]]));
    expect([e.store.state.editing.selection, e.store.state.editing.scope]).toEqual([part, 'need1>svg']);
    e.store.patch('editing', { selection: null, scope: null });
    e.ctl.booted(e.bridge as never);
    await vi.waitFor(() => expect(e.calls).toHaveLength(3));
    expect(e.calls[2]).toEqual(['enable', 'canvas.js', null, null]);
  });

  it('starts no text without editText, and forgets the pending part when the film resets', async () => {
    const e = editing();
    await e.ctl.selectInScope(part.id, 'need1>svg', false);
    e.ctl.booted(e.bridge as never);
    await vi.waitFor(() => expect(e.store.state.editing.selection).toEqual(part));
    expect(e.calls).toEqual([['enable', 'canvas.js', part.id, 'need1>svg']]);
    await e.ctl.selectInScope(part.id, 'need1>svg', true);
    e.ctl.reset();
    e.store.patch('editing', { selection: null, scope: null });
    e.ctl.booted(e.bridge as never);
    await vi.waitFor(() => expect(e.calls).toHaveLength(2));
    expect(e.calls[1]).toEqual(['enable', 'canvas.js', null, null]);
  });

  it('says why a new text cannot take the caret', async () => {
    const e = editing({ canBeginText: false, onPage: true });
    await e.ctl.selectInScope(part.id, 'need1>svg', true);
    expect([e.store.state.editing.selection, e.store.state.status]).toEqual([part, SVG_TEXT_STATUS]);
  });

  it('reloads the canvas when a canvas edit in flight kept the insert from showing', async () => {
    const e = editing();
    (e.ctl as unknown as { canvasEditsInFlight: number }).canvasEditsInFlight = 1;
    e.ctl.rebuilt({ ok: true, diagnostics: [], ms: 0, trigger: 'edit' });
    await e.ctl.selectInScope(part.id, 'need1>svg', false);
    expect(e.calls).toEqual([['reload']]);
  });

  it('drops the pending part at a reload that cannot restore, so a later reload keeps its own selection', async () => {
    const e = editing();
    await e.ctl.selectInScope(part.id, 'need1>svg', false);
    e.store.patch('editing', { canEdit: false });
    e.ctl.booted(e.bridge as never);
    e.store.patch('editing', { canEdit: true });
    e.ctl.booted(e.bridge as never);
    await vi.waitFor(() => expect(e.calls).toEqual([['enable', 'canvas.js', null, null]]));
  });
});

describe('the Insert Shape in Drawing menu', () => {
  const host = { store: { state: initialState, subscribe: () => () => {} }, dispatch: async () => {} };
  const submenu = (s: AppState) => (diagramMenu(host, s).edit ?? []).find((i) => i.label === 'Insert Shape in Drawing');

  it('lists the shapes, enabled only inside a drawing', () => {
    const inScope = { ...initialState, editing: { ...initialState.editing, canEdit: true, scope: 'need1>svg' } };
    const item = submenu(inScope);
    expect((item?.submenu as MenuItemConstructorOptions[]).map((i) => i.label)).toEqual(['Rectangle', 'Rounded Rectangle', 'Ellipse', 'Line', 'Arrow', 'Text']);
    expect(item?.enabled).toBe(true);
    expect(submenu({ ...inScope, editing: { ...inScope.editing, scope: null } })?.enabled).toBe(false);
  });
});
