// The diagram feature's connect: a connector drawn with the tool is composed at the selected
// hold's beat, applied as one batch (one undo step), and its path selected inside the wire layer.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { ComposeParams, ComposeResult } from '@sage/app-core/build-protocol';
import type { EditOp, EditResult } from '@sage/app-core/edit-protocol';
import { REPO_ROOT } from '@sage/sidecar/src/core-port.ts';
import { initialState, type AppState } from '../src/shared/state.ts';
import { Store } from '../src/main/state/store.ts';

vi.mock('electron', () => ({ Menu: {} }));
const { connectDrawn } = await import('../src/main/diagram/install.ts');
type Deps = Parameters<typeof connectDrawn>[0];
type ConnectMessage = Parameters<typeof connectDrawn>[1];

const fixture = (name: string) => JSON.parse(readFileSync(join(REPO_ROOT, 'tests/rpc/build', name), 'utf8'));
const COMPOSED: ComposeResult = fixture('talk.compose.response.connect.json').result;
const DRAWN: ConnectMessage = {
  type: 'connect', root: 'c4', from: 'c4-eye', to: 'bugchip', anchors: { from: 'auto', to: 'auto' }, d: 'M 100 100 L 400 100', heads: ['to'],
};
const NEEDS = { index: 3, at: 12, label: 'needs', backup: false, chapter: 'dfb', beat: 'dfb.needs' };

function setup({ beat = true, editable = true } = {}) {
  const state: AppState = beat
    ? { ...initialState, document: { ...initialState.document, holds: [NEEDS] }, playback: { ...initialState.playback, selectedHold: NEEDS.index } }
    : initialState;
  const store = new Store<AppState>(state);
  const composed: ComposeParams[] = [], applied: EditOp[] = [], selected: unknown[][] = [];
  const deps: Deps = {
    store,
    editable: () => editable,
    compose: async (p) => { composed.push(p); return COMPOSED; },
    saveText: async () => {},
    selectAfterReload: (...args) => { selected.push(args); return () => {}; },
    apply: async (op) => { applied.push(op); return { changed: ['scenes/dfb.html'] } as unknown as EditResult; },
  };
  return { store, deps, composed, applied, selected };
}

describe('diagram connect', () => {
  it('composes the drawn connector at the beat, applies one batch and selects the path in the wire layer', async () => {
    // Arrange
    const { deps, composed, applied, selected } = setup();
    // Act
    const ok = await connectDrawn(deps, DRAWN);
    // Assert
    expect(ok).toBe(true);
    const { type: _, ...drawn } = DRAWN;
    expect(composed).toEqual([{ intent: 'connect', beat: 'dfb.needs', ...drawn }]);
    expect(applied).toEqual([COMPOSED.op]);
    expect(applied[0]!.op).toBe('batch');
    expect(selected).toEqual([['c4-x-wire-3a7f', false, undefined, 'c4-x-wires']]);
  });

  it('refuses without a selected beat or when the canvas cannot be edited, composing nothing', async () => {
    // Arrange
    const noBeat = setup({ beat: false }), locked = setup({ editable: false });
    // Act
    const results = [await connectDrawn(noBeat.deps, DRAWN), await connectDrawn(locked.deps, DRAWN)];
    // Assert
    expect(results).toEqual([false, false]);
    expect([...noBeat.composed, ...locked.composed]).toEqual([]);
    expect(noBeat.store.state.status).toMatch(/hold/);
  });

  it('shows a refused compose as an error and applies nothing', async () => {
    // Arrange
    const { deps, store, applied } = setup();
    deps.compose = async () => { throw new Error('a connector cannot join an element to itself'); };
    // Act
    const ok = await connectDrawn(deps, DRAWN);
    // Assert
    expect(ok).toBe(false);
    expect(applied).toEqual([]);
    expect(store.state.error).toContain('cannot join an element to itself');
  });
});
