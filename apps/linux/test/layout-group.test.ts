// Group and Ungroup: the plan from the page, checked in main, then talk.compose and one edit.
import { describe, expect, it } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { GroupController, canGroup, canUngroup, type GroupControllerOptions } from '../src/main/layout/group-controller.ts';
import { layoutMenu } from '../src/main/layout/menu.ts';
import type { MenuHost } from '../src/main/menu-types.ts';
import { commandSchema } from '../src/shared/commands.ts';
import { initialState, type AppState, type SelectionItem } from '../src/shared/state.ts';
import { Store } from '../src/main/state/store.ts';

const obj = (id: string, tag = 'div'): SelectionItem => ({ id, tag, left: 0, top: 0, width: 10, height: 10, fontSize: 16, movable: true, editable: true });
const PLAN = { ok: true, ids: ['need1', 'need2'], box: { left: 420, top: 300, width: 920, height: 260 }, children: { need1: { left: 0, top: 0 }, need2: { left: 760, top: 0 } } };
const UNPLAN = { ok: true, id: 'needs', children: { need1: { left: 420, top: 300 }, need2: { left: 1180, top: 300 } } };

function stateWith(multi: SelectionItem[], selection: SelectionItem | null = multi[0] ?? null): AppState {
  return { ...initialState, editing: { ...initialState.editing, canEdit: true, selection, multi } };
}

function setup(s: AppState, plan: unknown, applyOk = true) {
  const store = new Store<AppState>(s);
  const applied: EditOp[] = [], selected: (readonly string[])[] = [], composed: unknown[] = [];
  const opts: GroupControllerOptions = {
    store, editable: () => true, activeRoot: async () => 'c5',
    planGroup: async () => plan, planUngroup: async () => plan,
    composeId: async (p) => { composed.push(p); return { ids: ['c5-x-group-0001'] }; },
    apply: async (op) => { applied.push(op); return applyOk ? { ok: true } as never : undefined; },
    selectAfterReload: (ids) => { selected.push(ids); return () => { selected.pop(); }; },
  };
  return { store, ctl: new GroupController(opts), applied, selected, composed };
}

describe('Group', () => {
  const two = stateWith([obj('need2'), obj('need1')]);

  it('sends groupElements with the plan\'s args, a composed id and made app, then selects the group', async () => {
    const t = setup(two, PLAN);
    expect(await t.ctl.group()).toBe(true);
    expect(t.composed).toEqual([{ intent: 'id', root: 'c5', kind: 'group' }]);
    expect(t.applied).toEqual([{ op: 'groupElements', args: { ids: PLAN.ids, id: 'c5-x-group-0001', box: PLAN.box, children: PLAN.children, made: 'app' } }]);
    expect(t.selected).toEqual([['c5-x-group-0001']]);
  });

  it.each([
    ['a foreign id', { ...PLAN, ids: ['need1', 'evil'], children: { need1: { left: 0, top: 0 }, evil: { left: 0, top: 0 } } }],
    ['a missing member', { ...PLAN, ids: ['need1'], children: { need1: { left: 0, top: 0 } } }],
    ['a child not in ids', { ...PLAN, children: { ...PLAN.children, evil: { left: 0, top: 0 } } }],
    ['a non-finite box', { ...PLAN, box: { ...PLAN.box, left: null } }],
    ['a negative width', { ...PLAN, box: { ...PLAN.box, width: -1 } }],
    ['no answer', null],
  ])('drops a plan with %s and sends nothing', async (_name, plan) => {
    const t = setup(two, plan);
    expect(await t.ctl.group()).toBe(false);
    expect(t.composed).toEqual([]);
    expect(t.applied).toEqual([]);
  });

  it('shows a refusal in the status line with an Ask Claude action', async () => {
    const t = setup(two, { ok: false, reason: 'layout-changed', message: '#need1 would paint over #b' });
    expect(await t.ctl.group()).toBe(false);
    const status = 'Could not group #need2, #need1: #need1 would paint over #b';
    expect(t.store.state.status).toBe(status);
    expect(t.store.state.statusAsk).toMatchObject({ status, ask: { id: 'need2', topic: 'element' } });
    expect(t.store.state.statusAsk?.ask.draft).toContain('#need1 would paint over #b');
    expect(t.applied).toEqual([]);
  });

  it('offers Ask Claude when the sidecar refuses the edit, and cancels the pending selection', async () => {
    const t = setup(two, PLAN, false);
    t.store.set('error', 'motion-selection-changed: beats/dfb.js selects #need1');
    expect(await t.ctl.group()).toBe(false);
    expect(t.store.state.statusAsk?.status).toContain('motion-selection-changed');
    expect(t.selected).toEqual([]);
  });
});

describe('Ungroup', () => {
  const one = stateWith([], obj('needs'));

  it('sends ungroupElement with the plan\'s children and reselects them', async () => {
    const t = setup(one, UNPLAN);
    expect(await t.ctl.ungroup()).toBe(true);
    expect(t.applied).toEqual([{ op: 'ungroupElement', args: { id: 'needs', children: UNPLAN.children } }]);
    expect(t.selected).toEqual([['need1', 'need2']]);
  });

  it('drops a plan for another wrapper, and shows a refusal', async () => {
    expect(await setup(one, { ...UNPLAN, id: 'other' }).ctl.ungroup()).toBe(false);
    const t = setup(one, { ok: false, reason: 'layout-changed', message: '#stations paints a background' });
    expect(await t.ctl.ungroup()).toBe(false);
    expect(t.store.state.status).toBe('Could not ungroup #needs: #stations paints a background');
    expect(t.applied).toEqual([]);
  });
});

describe('enablement, commands and menu', () => {
  const host = { store: { state: initialState, subscribe: () => () => {} }, dispatch: async () => {} } as MenuHost;
  const item = (s: AppState, label: string) => (layoutMenu(host, s).format ?? []).find((i) => i.label === label) as MenuItemConstructorOptions;

  it('enables Group for two or more objects and Ungroup for one div, on an editable paused canvas', () => {
    const two = stateWith([obj('a'), obj('b')]), one = stateWith([], obj('g')), text = stateWith([], obj('t', 'p'));
    expect([canGroup(two), canGroup(one), canUngroup(one), canUngroup(two), canUngroup(text)]).toEqual([true, false, true, false, false]);
    expect(canGroup({ ...two, playback: { ...two.playback, playing: true } })).toBe(false);
    expect(canUngroup(initialState)).toBe(false);
    expect(item(two, 'Group')).toMatchObject({ enabled: true, accelerator: 'CmdOrCtrl+G' });
    expect(item(two, 'Ungroup')).toMatchObject({ enabled: false, accelerator: 'CmdOrCtrl+Shift+G' });
  });

  it('accepts layout.group and layout.ungroup', () => {
    expect(commandSchema.safeParse({ type: 'layout.group' }).success).toBe(true);
    expect(commandSchema.safeParse({ type: 'layout.ungroup' }).success).toBe(true);
  });
});
