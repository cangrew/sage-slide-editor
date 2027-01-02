// Insert > Shape in Drawing: the entered drawing's insert context, a fresh id from talk.compose,
// the shape template (made app) as one insertSvgElement, then the new part selected in the scope.
import { describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';

vi.mock('electron', () => ({ Menu: {} }));

const { commandSchema } = await import('../src/shared/commands.ts');
const { initialState } = await import('../src/shared/state.ts');
const { Store } = await import('../src/main/state/store.ts');
const { insertShape, NO_SCOPE_STATUS } = await import('../src/main/diagram/install.ts');
const { diagramMenu } = await import('../src/main/diagram/menu.ts');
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
    apply: async (op) => { applied.push(op); return {} as Awaited<ReturnType<Deps['apply']>>; },
    selectInScope: async (id, scope, editText) => { selected.push({ id, scope, editText }); },
  };
  return { deps, store, composed, applied, selected };
}

describe('diagram.insertShape', () => {
  it('accepts each shape kind and refuses others', () => {
    for (const kind of ['rect', 'roundRect', 'ellipse', 'line', 'arrow', 'text']) {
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
        attrs: { id: 'need1-x-box-00aa', x: 40, y: 30, width: 80, height: 50, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'data-made': 'app' },
      },
    }]);
    expect(r.selected).toEqual([{ id: 'need1-x-box-00aa', scope: 'need1>svg', editText: false }]);
  });

  it('takes the compose kind, tag and paint for each shape, and text starts editing', async () => {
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
