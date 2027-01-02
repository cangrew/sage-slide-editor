// The inspector's Arrange buttons and the Format > Arrange menu share one rule for how many
// objects each command needs and one mapping to the layout.* command they send.
import { describe, expect, it } from 'vitest';
import { canvasObject } from '@sage/app-core/inspector-canvas';
import { commandSchema } from '../src/shared/commands.ts';
import {
  arrangeCount, canGroup, canUngroup, inspectorArrangeCount, layoutCommand, minObjects, type LayoutCommand,
} from '../src/shared/commands/layout.ts';
import { initialState, type AppState, type SelectionItem } from '../src/shared/state.ts';

const alignSlide: LayoutCommand = { kind: 'align', edge: 'center', to: 'slide' };
const alignSet: LayoutCommand = { kind: 'align', edge: 'left', to: 'selection' };
const distribute: LayoutCommand = { kind: 'distribute', axis: 'horizontal' };
const match: LayoutCommand = { kind: 'match', dimension: 'size' };

const member = (id: string): SelectionItem =>
  ({ id, tag: 'div', left: 0, top: 0, width: 10, height: 10, fontSize: 16, movable: true, editable: false });
const withSet = (ids: string[], playing = false): AppState => ({
  ...initialState,
  editing: { ...initialState.editing, canEdit: true, selection: null, multi: ids.map((id) => member(id)) },
  playback: { ...initialState.playback, playing },
});

describe('arrange buttons', () => {
  it('agree with the menu: off while the film plays or a member is an address', () => {
    const three = ['need1', 'need5', 'need4'];
    expect(inspectorArrangeCount(withSet(three), 3)).toBe(3);
    expect(inspectorArrangeCount(withSet(three, true), 3)).toBe(0);
    expect(inspectorArrangeCount(withSet(['need1', 'g1>div.t', 'need4']), 3)).toBe(0);
    expect(arrangeCount(withSet(three, true))).toBe(0);
  });

  it('counts only the members that can move', () => {
    expect(inspectorArrangeCount(withSet(['need1', 'need5', 'need4']), 2)).toBe(2);
  });

  it('needs one object to align to the slide, two to align or match, three to distribute', () => {
    expect([alignSlide, alignSet, match, distribute].map(minObjects)).toEqual([1, 2, 2, 3]);
  });

  it('sends each button as a layout command the main process accepts', () => {
    const sent = [alignSlide, alignSet, distribute, match].map(layoutCommand);
    expect(sent).toEqual([
      { type: 'layout.align', edge: 'center', to: 'slide' },
      { type: 'layout.align', edge: 'left', to: 'selection' },
      { type: 'layout.distribute', axis: 'horizontal' },
      { type: 'layout.matchSize', dimension: 'size' },
    ]);
    for (const c of sent) expect(commandSchema.safeParse(c).success).toBe(true);
  });
});

describe('group buttons', () => {
  const single = (tag: string): AppState => ({
    ...initialState,
    editing: { ...initialState.editing, canEdit: true, selection: canvasObject({ id: 'stations', tag }), multi: [] },
  });

  it('share the menu rule: Group for a set, Ungroup for one selected div', () => {
    expect([canGroup(withSet(['need1', 'need2'])), canUngroup(withSet(['need1', 'need2']))]).toEqual([true, false]);
    expect([canGroup(single('div')), canUngroup(single('div')), canUngroup(single('p'))]).toEqual([false, true, false]);
    expect(canGroup(withSet(['need1', 'need2'], true))).toBe(false);
  });

  it('send layout commands the main process accepts', () => {
    for (const type of ['layout.group', 'layout.ungroup']) expect(commandSchema.safeParse({ type }).success).toBe(true);
  });
});
