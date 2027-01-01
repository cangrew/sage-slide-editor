// The undo count an outside change reports stays visible after that change's rebuild.
import { describe, expect, it } from 'vitest';
import type { BuiltParams } from '@sage/app-core/sidecar-protocol';
import { initialState, type AppState } from '../src/shared/state.ts';
import { Store } from '../src/main/state/store.ts';
import { EditingController, type EditingOptions } from '../src/main/canvas/editing-controller.ts';

const built = (trigger: BuiltParams['trigger'], ok = true): BuiltParams => ({ ok, diagnostics: [], ms: 12, trigger });

function setup() {
  const store = new Store<AppState>(initialState);
  const opts = { store, sidecar: {}, canvas: {}, script: () => undefined, nativeUndo: () => {} } as unknown as EditingOptions;
  return { store, ctl: new EditingController(opts) };
}

describe('EditingController undo status', () => {
  it('keeps the undo count in front of the rebuild status that follows the change', async () => {
    const { store, ctl } = setup();
    await ctl.changedExternally({ paths: ['scenes/b.html'], source: 'claude' });
    store.set('status', 'Rebuilt in 12 ms'); // what TalkController.built sets before the hook
    ctl.rebuilt(built('change'));
    expect(store.state.status).toBe('Claude changed: scenes/b.html. Undo history kept. Rebuilt in 12 ms');
  });

  it('leaves a later edit\'s rebuild status alone', async () => {
    const { store, ctl } = setup();
    await ctl.changedExternally({ paths: ['scenes/b.html'], source: 'external' });
    ctl.rebuilt(built('change'));
    store.set('status', 'Rebuilt in 9 ms');
    ctl.rebuilt(built('edit'));
    ctl.rebuilt(built('change'));
    expect(store.state.status).toBe('Rebuilt in 9 ms');
  });

  it('drops the undo status when the change build fails', async () => {
    const { store, ctl } = setup();
    await ctl.changedExternally({ paths: ['talk.json'], source: 'claude' });
    ctl.buildFailed(built('change', false));
    store.set('status', 'Rebuilt in 30 ms'); // a later app-only change build, with no changedExternally
    ctl.rebuilt(built('change'));
    expect(store.state.status).toBe('Rebuilt in 30 ms');
  });

  it('drops the undo status when the talk closes', async () => {
    const { store, ctl } = setup();
    await ctl.changedExternally({ paths: ['talk.json'], source: 'claude' });
    ctl.closed();
    store.set('status', 'Rebuilt in 30 ms');
    ctl.rebuilt(built('change'));
    expect(store.state.status).toBe('Rebuilt in 30 ms');
  });

  it('passes the change\'s rebasable paths to the prune', async () => {
    const { ctl } = setup();
    const calls: unknown[][] = [];
    ctl.edits.externalChange = (...args) => { calls.push(args); return Promise.resolve(0); };
    await ctl.changedExternally({ paths: ['talk.json', 'scenes/b.html'], source: 'claude', rebasable: ['talk.json'] });
    expect(calls).toStrictEqual([[['talk.json', 'scenes/b.html'], ['talk.json']]]);
  });

  it('shows a failed prune as the error instead of rejecting', async () => {
    const { store, ctl } = setup();
    ctl.edits.externalChange = () => Promise.reject(new Error('prune failed'));
    await expect(ctl.changedExternally({ paths: ['scenes/b.html'], source: 'external' })).resolves.toBeUndefined();
    expect(store.state.error).toBe('prune failed');
  });
});
