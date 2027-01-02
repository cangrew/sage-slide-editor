// The inspector's Arrange buttons and the Format > Arrange menu share one rule for how many
// objects each command needs and one mapping to the layout.* command they send.
import { describe, expect, it } from 'vitest';
import { commandSchema } from '../src/shared/commands.ts';
import { layoutCommand, minObjects, type LayoutCommand } from '../src/shared/commands/layout.ts';

const alignSlide: LayoutCommand = { kind: 'align', edge: 'center', to: 'slide' };
const alignSet: LayoutCommand = { kind: 'align', edge: 'left', to: 'selection' };
const distribute: LayoutCommand = { kind: 'distribute', axis: 'horizontal' };
const match: LayoutCommand = { kind: 'match', dimension: 'size' };

describe('arrange buttons', () => {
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
