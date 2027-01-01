// The build feature: its commands' schemas and the controller's gate.
import { describe, expect, it } from 'vitest';
import { commandSchema } from '../src/shared/commands.ts';
import { initialState, type AppState } from '../src/shared/state.ts';
import { Store } from '../src/main/state/store.ts';
import { SpineSnapshot } from '@sage/app-core/inspector';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { BuildController, LOCKED_TIMING_STATUS, PLAYING_STATUS } from '../src/main/build/controller.ts';

function spineWith(a: unknown, b: unknown = []): SpineSnapshot {
  const beats = [{ id: 'a', label: 'A', builds: a }, { id: 'b', label: 'B', builds: b }];
  return SpineSnapshot.parse(JSON.stringify({ chapters: [{ id: 'c1', label: 'One', beats }] }));
}

const KNOWN = new Map([['fly-in', 'entrance'], ['fly-out', 'exit']] as const);

function setup(editable = true, spine = spineWith([])) {
  const store = new Store<AppState>(initialState);
  const gate = { editable, locked: false };
  const applied: EditOp[] = [];
  const ctl = new BuildController({
    store, editable: () => gate.editable, spine: () => spine, timingLocked: () => gate.locked, known: () => KNOWN,
    apply: async (op) => { applied.push(op); return {} as never; },
  });
  return { store, gate, ctl, applied };
}

describe('build commands', () => {
  it.each([
    { type: 'build.insert', kind: 'text' },
    { type: 'build.insert', kind: 'arrow' },
    { type: 'build.delete' },
    { type: 'build.duplicate' },
    { type: 'build.arrange', to: 'front' },
    { type: 'build.arrange', to: 'backward' },
    { type: 'build.insertImage' },
    { type: 'build.replaceImage' },
    { type: 'edit.cut' },
    { type: 'edit.copy' },
    { type: 'edit.paste' },
  ])('accepts $type', (cmd) => {
    // Act
    const parsed = commandSchema.safeParse(cmd);
    // Assert
    expect(parsed.success).toBe(true);
  });

  it.each([
    { type: 'build.timing', id: 'x', appears: { beat: 'c1.b', t: 0.5, preset: 'fly-in' }, leaves: 'never' },
    { type: 'build.timing', id: 'x', leaves: { beat: 'c1.b', dur: null } },
  ])('accepts timing %j', (cmd) => {
    expect(commandSchema.safeParse(cmd).success).toBe(true);
  });

  it.each([
    { type: 'build.insert' },
    { type: 'build.timing', id: 'x', appears: 'never' },
    { type: 'build.insert', kind: 'image' },
    { type: 'build.insert', kind: 'script' },
    { type: 'build.arrange', to: 'sideways' },
    { type: 'build.arrange', to: { index: 2 } },
  ])('rejects %j', (cmd) => {
    // Act
    const parsed = commandSchema.safeParse(cmd);
    // Assert
    expect(parsed.success).toBe(false);
  });
});

describe('BuildController', () => {
  it('refuses while the film is playing and says why', () => {
    // Arrange: the talk is editable, so only playback blocks.
    const { store, ctl } = setup(true);
    store.patch('playback', { playing: true });
    // Act
    const ready = ctl.ready();
    // Assert
    expect(ready).toBe(false);
    expect(store.state.status).toBe('Pause the film to insert or change objects.');
  });

  it('refuses when the talk cannot be edited', () => {
    // Arrange
    const { store, ctl } = setup(false);
    // Act
    const ready = ctl.ready();
    // Assert
    expect(ready).toBe(false);
    expect(store.state.status).toBe('Objects can be changed only on a paused, editable talk.');
  });

  it('is ready on a paused editable talk and leaves the status alone', () => {
    // Arrange
    const { store, ctl } = setup(true);
    // Act
    const ready = ctl.ready();
    // Assert
    expect(ready).toBe(true);
    expect(store.state.status).toBeNull();
  });

  it('refuses every action while playing', async () => {
    // Arrange: the talk is editable, so only playback blocks.
    const { store, ctl } = setup(true);
    store.patch('playback', { playing: true });
    const actions = [
      () => ctl.insert('box'), () => ctl.delete(), () => ctl.duplicate(),
      () => ctl.arrange('front'), () => ctl.insertImage(), () => ctl.replaceImage(),
      () => ctl.cut(), () => ctl.copy(), () => ctl.paste(),
    ];
    for (const action of actions) {
      store.set('status', null);
      // Act
      const result = await action();
      // Assert
      expect(result).toBe(false);
      expect(store.state.status).toBe(PLAYING_STATUS);
    }
  });
});

describe('BuildController.timing', () => {
  const entrance = { sel: '#x', effect: 'in', t: 0.5 };
  const exit = { sel: '#x', effect: 'out', t: 2 };

  it('moves the entrance between beats as one batch', async () => {
    // Arrange
    const { ctl, applied } = setup(true, spineWith([entrance, { sel: '#y', effect: 'in', t: 0 }], []));
    // Act
    const ok = await ctl.timing({ id: 'x', appears: { beat: 'c1.b' } });
    // Assert
    expect(ok).toBe(true);
    expect(applied).toEqual([{
      op: 'batch', args: { title: 'Timing', ops: [
        { op: 'setBuilds', args: { ref: 'c1.a', builds: [{ sel: '#y', effect: 'in', t: 0 }] } },
        { op: 'setBuilds', args: { ref: 'c1.b', builds: [entrance] } },
      ] },
    }]);
  });

  it('Leaves Never removes the exit but keeps the entrance', async () => {
    // Arrange
    const { ctl, applied } = setup(true, spineWith([entrance, exit]));
    // Act
    await ctl.timing({ id: 'x', leaves: 'never' });
    // Assert
    expect(applied).toEqual([{ op: 'setBuilds', args: { ref: 'c1.a', builds: [entrance] } }]);
  });

  it('keeps t when the preset is swapped', async () => {
    // Arrange
    const { ctl, applied } = setup(true, spineWith([{ ...entrance, t: 1.5, x: -40 }]));
    // Act
    await ctl.timing({ id: 'x', appears: { preset: 'fly-in', params: { from: 'left' } } });
    // Assert
    expect(applied).toEqual([{
      op: 'setBuilds', args: { ref: 'c1.a', builds: [{ sel: '#x', t: 1.5, preset: 'fly-in', params: { from: 'left' } }] },
    }]);
  });

  it('refuses a locked element and says why', async () => {
    // Arrange
    const { store, gate, ctl, applied } = setup(true, spineWith([entrance]));
    gate.locked = true;
    // Act
    const ok = await ctl.timing({ id: 'x', appears: { t: 1 } });
    // Assert
    expect(ok).toBe(false);
    expect(applied).toEqual([]);
    expect(store.state.status).toBe(LOCKED_TIMING_STATUS);
  });

  it('finds a preset entrance again after the swap and moves it', async () => {
    // Arrange: the entrance is already a Fly In preset step.
    const flyIn = { sel: '#x', t: 1.5, preset: 'fly-in' };
    const { ctl, applied } = setup(true, spineWith([flyIn]));
    await ctl.timing({ id: 'x', appears: { beat: 'c1.b' } });
    // Assert: moved, not duplicated as a new effect step.
    expect(applied).toEqual([{
      op: 'batch', args: { title: 'Timing', ops: [
        { op: 'setBuilds', args: { ref: 'c1.a', builds: [] } },
        { op: 'setBuilds', args: { ref: 'c1.b', builds: [{ ...flyIn }] } },
      ] },
    }]);
  });

  it.each([
    { leaves: { preset: 'fly-in' } },
    { appears: { preset: 'fly-out' } },
    { appears: { preset: 'mystery' } },
  ])('refuses a preset of the wrong or unknown kind %j', async (side) => {
    const { store, ctl, applied } = setup(true, spineWith([entrance, exit]));
    const ok = await ctl.timing({ id: 'x', ...side });
    expect(ok).toBe(false);
    expect(applied).toEqual([]);
    expect(store.state.status).toMatch(/is not a known (entrance|exit) preset/);
  });

  it('does not add a second entrance beside a preset step of unknown kind', async () => {
    const { store, ctl, applied } = setup(true, spineWith([{ sel: '#x', t: 0, preset: 'mystery' }]));
    const ok = await ctl.timing({ id: 'x', appears: { beat: 'c1.b' } });
    expect(ok).toBe(false);
    expect(applied).toEqual([]);
    expect(store.state.status).toMatch(/unknown kind/);
  });

  it('edits timing in valid beats when another beat is malformed', async () => {
    // Arrange: beat b's builds are not a list.
    const { ctl, applied } = setup(true, spineWith([entrance, exit], { bad: true }));
    const moved = await ctl.timing({ id: 'x', appears: { t: 1 } });
    const never = await ctl.timing({ id: 'x', leaves: 'never' });
    expect([moved, never]).toEqual([true, true]);
    expect(applied).toEqual([
      { op: 'setBuilds', args: { ref: 'c1.a', builds: [{ ...entrance, t: 1 }, exit] } },
      { op: 'setBuilds', args: { ref: 'c1.a', builds: [entrance] } },
    ]);
  });
});
