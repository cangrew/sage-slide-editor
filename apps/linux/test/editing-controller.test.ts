import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EditingController, type EditingOptions } from '../src/main/canvas/editing-controller.ts';
import { Store } from '../src/main/state/store.ts';
import { initialState, type AppState } from '../src/shared/state.ts';
import type { TalkFolder } from '@sage/app-core/talk-folder';

const talkJson = (label: string): string => JSON.stringify({
  chapters: [{ id: 'line', scene: 'scenes/line.html', beats: [{ id: 'title', label }] }],
});
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function opened(): { root: string; store: Store<AppState>; ctl: EditingController } {
  const root = mkdtempSync(join(tmpdir(), 'sage-editing-'));
  dirs.push(root);
  writeFileSync(join(root, 'talk.json'), talkJson('Title'));
  const store = new Store<AppState>(initialState);
  const ctl = new EditingController({
    store, sidecar: { current: undefined }, canvas: { overlay: undefined },
    script: () => undefined, nativeUndo: () => undefined,
  } as unknown as EditingOptions);
  ctl.opened({} as TalkFolder, { path: join(root, 'build/index.html'), root, readOnly: false });
  return { root, store, ctl };
}

describe('EditingController outside changes', () => {
  it('keeps Claude-sourced changes out of the changed beats', () => {
    // Arrange
    const { root, store, ctl } = opened();

    // Act
    writeFileSync(join(root, 'talk.json'), talkJson('Retitled'));
    ctl.changedExternally({ paths: ['scenes/line.html', 'talk.json'], source: 'claude' });
    ctl.rebuilt({} as Parameters<EditingController['rebuilt']>[0]);

    // Assert
    expect(store.state.editing.changedBeats).toEqual([]);
  });

  it('badges beats an outside change touched', () => {
    // Arrange
    const { store, ctl } = opened();

    // Act
    ctl.changedExternally({ paths: ['scenes/line.html'], source: 'external' });

    // Assert
    expect(store.state.editing.changedBeats).toEqual(['line.title']);
  });
});
