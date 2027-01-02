// The Layers row context menu: what each item offers for a row, and the command it dispatches.
import { describe, expect, it } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { layerMenu, nextRenameRequest, openLayerMenu } from '../src/main/layout/layer-menu.ts';
import type { MenuHost } from '../src/main/menu-types.ts';
import { commandSchema, type Command } from '../src/shared/commands.ts';
import { initialState, type AppState, type SelectionItem } from '../src/shared/state.ts';
import type { LayerRowView } from '../src/shared/state/layers.ts';

const row = (id: string, tag = 'div', locked = false): LayerRowView =>
  ({ id, parent: null, depth: 0, tag, label: id, made: null, locked, range: '', visible: [true] });
const obj = (id: string, tag = 'div'): SelectionItem =>
  ({ id, tag, left: 0, top: 0, width: 10, height: 10, fontSize: 16, movable: true, editable: true });

/** An editable, paused talk whose Layers show #needs (div), #title (h1, locked) and #bugchip. */
function stateWith(selection: SelectionItem[], hidden: string[] = []): AppState {
  return {
    ...initialState,
    editing: { ...initialState.editing, canEdit: true, selection: selection[0] ?? null, multi: selection.length > 1 ? selection : [] },
    layers: { ...initialState.layers, chapter: 'c1', rows: [row('needs'), row('title', 'h1', true), row('bugchip', 'span')], hidden },
  };
}

function menu(s: AppState, id: string) {
  const sent: Command[] = [];
  const host: MenuHost = { store: { state: s, subscribe: () => () => {} }, dispatch: async (c) => { sent.push(c); } };
  const items = layerMenu(host, s, id);
  const byLabel = (label: string) => items.find((i) => i.label === label);
  const click = (i: MenuItemConstructorOptions | undefined) => { (i?.click as (() => void) | undefined)?.(); return sent.at(-1); };
  return { items, byLabel, click, sent };
}

describe('the Layers row context menu', () => {
  it('offers Arrange, Group, Ungroup, Lock, Rename, Hide, Delete and Ask Claude', () => {
    // Act
    const { items } = menu(stateWith([obj('needs')]), 'needs');
    // Assert
    expect(items.filter((i) => i.type !== 'separator').map((i) => i.label))
      .toEqual(['Arrange', 'Group', 'Ungroup', 'Lock', 'Rename…', 'Hide', 'Delete', 'Ask Claude']);
  });

  it('enables Ungroup for a div row, Group only with a set, and labels Unlock and Show after the row', () => {
    // Arrange
    const div = menu(stateWith([obj('needs')]), 'needs');
    const heading = menu(stateWith([obj('title', 'h1')], ['title']), 'title');
    const set = menu(stateWith([obj('needs'), obj('bugchip', 'span')]), 'bugchip');
    // Assert
    expect([div.byLabel('Group')?.enabled, div.byLabel('Ungroup')?.enabled]).toEqual([false, true]);
    expect([heading.byLabel('Ungroup')?.enabled, heading.byLabel('Unlock')?.enabled, heading.byLabel('Show')?.enabled]).toEqual([false, true, true]);
    expect([set.byLabel('Group')?.enabled, set.byLabel('Ungroup')?.enabled]).toEqual([true, false]);
  });

  it('disables the edits while playing, and offers nothing for an unknown row', () => {
    // Arrange
    const s = stateWith([obj('needs')]);
    const playing = menu({ ...s, playback: { ...s.playback, playing: true } }, 'needs');
    // Assert
    expect(['Arrange', 'Ungroup', 'Lock', 'Rename…', 'Delete'].map((l) => playing.byLabel(l)?.enabled)).toEqual([false, false, false, false, false]);
    expect([playing.byLabel('Hide')?.enabled, playing.byLabel('Ask Claude')?.enabled]).toEqual([true, true]);
    expect(menu(s, 'nope').items).toEqual([]);
  });

  it('dispatches each item\'s command, each one a valid command', () => {
    // Arrange
    const { byLabel, click, items } = menu(stateWith([obj('title', 'h1')], ['title']), 'title');
    const arrange = (byLabel('Arrange')?.submenu ?? []) as MenuItemConstructorOptions[];
    // Act
    const sent = [
      click(arrange[0]), click(byLabel('Group')), click(byLabel('Ungroup')), click(byLabel('Unlock')),
      click(byLabel('Rename…')), click(byLabel('Show')), click(byLabel('Delete')), click(byLabel('Ask Claude')),
    ];
    // Assert
    expect(items.length).toBeGreaterThan(8);
    expect(sent).toEqual([
      { type: 'build.arrange', to: 'front' },
      { type: 'layout.group' },
      { type: 'layout.ungroup' },
      { type: 'layout.lock', locked: false, ids: ['title'] },
      { type: 'layers.beginRename', id: 'title' },
      { type: 'layers.toggleHidden', id: 'title' },
      { type: 'build.delete' },
      { type: 'claude.askAbout', id: 'title' },
    ]);
    expect(sent.every((c) => commandSchema.safeParse(c).success)).toBe(true);
    expect(commandSchema.safeParse({ type: 'layers.menu', id: 'title' }).success).toBe(true);
  });

  it('disables Arrange, Group, Ungroup and Delete when the row did not become the selection', () => {
    // Act: the select left #needs selected (the row #bugchip is not at this hold).
    const { byLabel } = menu(stateWith([obj('needs')]), 'bugchip');
    // Assert
    expect(['Arrange', 'Group', 'Ungroup', 'Delete'].map((l) => byLabel(l)?.enabled)).toEqual([false, false, false, false]);
    expect(['Lock', 'Rename…', 'Hide', 'Ask Claude'].map((l) => byLabel(l)?.enabled)).toEqual([true, true, true, true]);
  });
});

describe('opening the Layers row context menu', () => {
  /** A host whose select swaps the selection to the row, recording the calls in order. */
  function open(initial: SelectionItem[], id: string) {
    let s = stateWith(initial);
    const calls: string[] = [];
    const popped: MenuItemConstructorOptions[][] = [];
    const host: MenuHost = { store: { get state() { return s; }, subscribe: () => () => {} }, dispatch: async () => {} };
    const deps = {
      selectedIds: () => [s.editing.selection, ...s.editing.multi].flatMap((o) => (o ? [o.id] : [])),
      select: async (to: string) => { calls.push(`select ${to}`); s = stateWith([obj(to)]); },
      popup: (items: MenuItemConstructorOptions[]) => { calls.push('popup'); popped.push(items); },
    };
    return { run: () => openLayerMenu(host, deps, id), calls, popped, state: () => s };
  }

  it('selects an unselected row before building the menu, so Delete acts on it', async () => {
    // Arrange
    const o = open([obj('needs')], 'bugchip');
    // Act
    await o.run();
    // Assert
    expect(o.calls).toEqual(['select bugchip', 'popup']);
    expect(o.popped[0]?.find((i) => i.label === 'Delete')?.enabled).toBe(true);
  });

  it('keeps a multi-selection that holds the row', async () => {
    // Arrange
    const o = open([obj('needs'), obj('bugchip', 'span')], 'bugchip');
    // Act
    await o.run();
    // Assert
    expect(o.calls).toEqual(['popup']);
    expect(o.state().editing.multi.map((m) => m.id)).toEqual(['needs', 'bugchip']);
    expect(o.popped[0]?.find((i) => i.label === 'Group')?.enabled).toBe(true);
  });

  it('neither selects nor pops a menu for a row that is gone', async () => {
    // Arrange
    const o = open([obj('needs')], 'gone');
    // Act
    await o.run();
    // Assert
    expect(o.calls).toEqual([]);
  });

  it('counts rename requests up, so renaming the same row again starts afresh', () => {
    // Arrange
    const first = nextRenameRequest(stateWith([]), 'title');
    const s = stateWith([]);
    // Act
    const second = nextRenameRequest({ ...s, layers: { ...s.layers, renameRequest: first } }, 'title');
    // Assert
    expect([first, second]).toEqual([{ id: 'title', n: 1 }, { id: 'title', n: 2 }]);
  });
});
