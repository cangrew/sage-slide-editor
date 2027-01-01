// The build feature: its commands' schemas and the controller's gate.
import { describe, expect, it } from 'vitest';
import { commandSchema } from '../src/shared/commands.ts';
import { initialState, type AppState } from '../src/shared/state.ts';
import { Store } from '../src/main/state/store.ts';
import { BuildController, PLAYING_STATUS } from '../src/main/build/controller.ts';

function setup(editable = true) {
  const store = new Store<AppState>(initialState);
  const gate = { editable };
  const ctl = new BuildController({ store, editable: () => gate.editable });
  return { store, gate, ctl };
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
    { type: 'build.insert' },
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
