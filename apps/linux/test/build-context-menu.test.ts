// The element context menu: its items and their enablement, the menu message check, and the
// extra-items hook later areas register with.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { contextMenuItems, menuShown, registerContextItems, type ContextMenuItem } from '../src/main/build/context-menu.ts';
import { CANVAS_OPTIONS } from '../src/main/canvas/canvas-script.ts';
import { initialState, type AppState } from '../src/shared/state.ts';

const SELECTED = { id: 'c5-eye', tag: 'div', left: 0, top: 0, width: 10, height: 10, fontSize: 16, movable: true, editable: true };

function state(selected: boolean, playing = false): AppState {
  return {
    ...initialState,
    editing: { ...initialState.editing, canEdit: true, selection: selected ? SELECTED : null },
    playback: { ...initialState.playback, playing },
  };
}

/** label to enabled, with the Arrange submenu flattened in as "Arrange/<label>". */
function enablement(items: ContextMenuItem[], prefix = ''): Record<string, boolean> {
  return Object.fromEntries(items.flatMap((i): [string, boolean][] => {
    if (i.kind === 'separator') return [];
    if (i.kind === 'submenu') return Object.entries(enablement(i.items, `${i.label}/`));
    return [[prefix + i.label, i.enabled]];
  }));
}

const labels = (items: ContextMenuItem[]) => items.flatMap((i) => (i.kind === 'separator' ? [] : [i.label]));

let unregister: (() => void) | undefined;
afterEach(() => { unregister?.(); unregister = undefined; });

describe('element context menu', () => {
  it('lists the items in order', () => {
    expect(labels(contextMenuItems(state(true), true))).toEqual([
      'Cut', 'Copy', 'Paste', 'Duplicate', 'Delete', 'Arrange', 'Appear here', 'Leave here', 'Add Animation…', 'Ask Claude about this',
    ]);
  });

  it('enables the object items with a selection on a paused, editable canvas', () => {
    const e = enablement(contextMenuItems(state(true), true));
    for (const k of ['Cut', 'Copy', 'Paste', 'Duplicate', 'Delete', 'Arrange/Bring to Front', 'Arrange/Send to Back', 'Ask Claude about this']) expect(e[k]).toBe(true);
    // Their commands arrive with the Timing and Animation steps.
    for (const k of ['Appear here', 'Leave here', 'Add Animation…']) expect(e[k]).toBe(false);
    const ask = contextMenuItems(state(true), true).find((i) => i.kind === 'action' && i.label === 'Ask Claude about this');
    expect(ask).toMatchObject({ command: { type: 'claude.askAbout', id: 'c5-eye', topic: 'element' } });
  });

  it('without a selection only Paste (with a clip) is enabled', () => {
    const e = enablement(contextMenuItems(state(false), true));
    expect(Object.entries(e).filter(([, on]) => on).map(([k]) => k)).toEqual(['Paste']);
    expect(enablement(contextMenuItems(state(false), false)).Paste).toBe(false);
  });

  it('while playing only Ask Claude stays enabled', () => {
    const e = enablement(contextMenuItems(state(true, true), true));
    expect(Object.entries(e).filter(([, on]) => on).map(([k]) => k)).toEqual(['Ask Claude about this']);
  });

  it('a menu message is shown only for the current selection', () => {
    expect(menuShown({ type: 'menu', id: 'c5-eye', x: 1, y: 2 }, state(true))).toBe(true);
    expect(menuShown({ type: 'menu', id: 'other', x: 1, y: 2 }, state(true))).toBe(false);
    expect(menuShown({ type: 'menu', x: 1, y: 2 }, state(true))).toBe(false);
    expect(menuShown({ type: 'menu', id: 'c5-eye', x: 1, y: 2 }, state(false))).toBe(false);
    expect(menuShown({ type: 'menu', x: 1, y: 2 }, state(false))).toBe(true);
  });

  it("a registered provider's item appears before Ask Claude for a matching selection only", () => {
    unregister = registerContextItems(({ selection }) => (selection?.id === 'c5-eye'
      ? [{ label: 'Convert to Connector', command: { type: 'build.duplicate' }, enabled: true }]
      : []));
    const l = labels(contextMenuItems(state(true), true));
    expect(l.slice(-2)).toEqual(['Convert to Connector', 'Ask Claude about this']);
    const other = { ...state(true), editing: { ...state(true).editing, selection: { ...SELECTED, id: 'c5-title' } } };
    expect(labels(contextMenuItems(other, true))).not.toContain('Convert to Connector');
    unregister();
    unregister = undefined;
    expect(labels(contextMenuItems(state(true), true))).not.toContain('Convert to Connector');
  });

  it('a throwing provider is reported and skipped, and the other items still appear', () => {
    const failing = registerContextItems(() => { throw new Error('boom'); });
    unregister = registerContextItems(() => [{ label: 'Convert to Connector', command: { type: 'build.duplicate' }, enabled: true }]);
    const onError = vi.fn();
    try {
      const l = labels(contextMenuItems(state(true), true, onError));
      expect(l.slice(-2)).toEqual(['Convert to Connector', 'Ask Claude about this']);
      expect(l).toContain('Cut');
      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'boom' }));
    } finally { failing(); }
  });

  it('turns on the canvas right-click', () => {
    expect(CANVAS_OPTIONS).toMatchObject({ build: true, menu: true });
  });
});
