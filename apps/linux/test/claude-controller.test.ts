// The Claude controller with a fake sidecar client: notifications into the slice, the sidecar's
// app.* requests, following edited beats, materials and their preview.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { memoryStore } from '@sage/app-core/platform';
import { rpcFault, type SidecarClient } from '@sage/app-core/sidecar-client';
import { ErrorCode } from '@sage/app-core/sidecar-protocol';
import type { EditResult, Inverse } from '@sage/app-core/edit-protocol';
import type { Hold } from '@sage/app-core/talk-folder';
import { initialState, type AppState } from '../src/shared/state.ts';
import { Store } from '../src/main/state/store.ts';
import { FilmRoots } from '../src/main/films/film-roots.ts';
import { ClaudeController } from '../src/main/claude/claude-controller.ts';
import { EditingController, type EditingOptions } from '../src/main/canvas/editing-controller.ts';
import type { CanvasBridge } from '../src/main/canvas/canvas-bridge.ts';
import { canvasStateResult } from '../src/main/claude/chat-view.ts';
import { listedPaths, looksLikeText, previewKind } from '../src/main/claude/materials-access.ts';

const cleanup: (() => void)[] = [];
afterEach(() => { for (const c of cleanup.splice(0)) c(); });

const holds: Hold[] = [
  { index: 1, at: 5, label: 'Title', backup: false, beat: 'line.title' },
  { index: 2, at: 13.5, label: 'Second', backup: false, beat: 'line.two' },
];

function setup({ canRevert = true } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'sage-claudectl-')));
  cleanup.push(() => rmSync(base, { recursive: true, force: true }));
  const talk = join(base, 'talk');
  mkdirSync(join(base, 'paper'), { recursive: true });
  mkdirSync(talk);
  writeFileSync(join(talk, 'talk.json'), JSON.stringify({ materials: { paper: '../paper', missing: '../nope' } }));
  writeFileSync(join(base, 'paper/main.tex'), '\\section{A}\n');
  writeFileSync(join(base, 'paper/fig.png'), 'png');
  const store = new Store<AppState>({ ...initialState, document: { ...initialState.document, holds, duration: 20 }, playback: { t: 13.5, playing: false, selectedHold: 2 } });
  const calls: { method: string; params: unknown }[] = [];
  const client = { call: async (method: string, _schema: unknown, params?: unknown) => { calls.push({ method, params }); return method === 'claude.send' ? { turn: 1 } : method === 'claude.interrupt' ? { interrupted: true } : {}; } } as unknown as SidecarClient;
  const seeks: number[] = [];
  const shell = { revealed: [] as string[], reveal(p: string) { this.revealed.push(p); }, open: async () => '' };
  const settings = memoryStore();
  const reverts: Inverse[] = [];
  /** Files the fake sidecar refuses to revert (they changed after the turn). */
  const changedSince = new Set<string>();
  const revert = async (inv: Inverse): Promise<EditResult> => {
    const refused = Object.keys(inv.digests).filter((f) => changedSince.has(f));
    if (refused.length > 0) throw rpcFault(ErrorCode.editConflict, 'changed', { files: refused });
    reverts.push(inv);
    return { inverse: { patches: [], digests: {} }, changed: Object.keys(inv.digests), ok: true, diagnostics: [] };
  };
  const marks: (readonly string[])[] = [];
  const ctl = new ClaudeController({
    store, settings, client: async () => client, roots: new FilmRoots(), shell, ...(canRevert ? { revert } : {}),
    mark: (ids) => marks.push(ids),
    seek: (t) => { seeks.push(t); store.patch('playback', { t }); },
  });
  return { base, talk, store, calls, seeks, shell, settings, ctl, reverts, changedSince, marks };
}

describe('chat', () => {
  test('a send reaches the sidecar with the effort and model, and the user message shows at once', async () => {
    // Arrange
    const { ctl, calls, store } = setup();
    ctl.setEffort('xhigh');

    // Act
    await ctl.send('  Fix the title  ');

    // Assert
    expect(calls).toEqual([{ method: 'claude.send', params: { text: 'Fix the title', effort: 'xhigh', model: 'claude-opus-5-5' } }]);
    expect(store.state.claude.entries).toEqual([{ kind: 'user', id: 1, text: 'Fix the title' }]);
    expect(store.state.claude.phase).toBe('running');
  });

  test('claude notifications stream into the slice and other methods are ignored', () => {
    const { ctl, store } = setup();
    ctl.notification('claude.delta', { text: 'Hello ' });
    ctl.notification('claude.delta', { text: 'world' });
    ctl.notification('talk.exportProgress', { done: 1 });
    expect(store.state.claude.entries).toEqual([{ kind: 'assistant', id: 1, text: 'Hello world' }]);
  });

  test('an unknown model is refused and a known one is remembered in the settings', () => {
    const { ctl, settings, store } = setup();
    expect(() => ctl.setModel('gpt')).toThrow(/Unknown Claude model/);
    ctl.setModel('claude-haiku-5-5');
    expect(settings.get('claude.model')).toBe('claude-haiku-5-5');
    expect(store.state.claude.chosenModel).toBe('claude-haiku-5-5');
  });

  test('a finished edit to a beat moves the canvas there while following, not when pinned', () => {
    // Arrange
    const { ctl, seeks, store } = setup();
    const edit = { id: 'e1', name: 'Edit', summary: 'scenes/line.html', status: 'done', beat: 'line.title' };

    // Act
    ctl.notification('claude.tool', edit);
    ctl.chat.setFollowsClaude(false);
    ctl.notification('claude.tool', { ...edit, id: 'e2', beat: 'line.two' });

    // Assert
    expect(seeks).toEqual([5]);
    expect(store.state.playback.selectedHold).toBe(1);
    expect(store.state.claude.lastEditedBeat).toBe('line.two');
  });
});

describe('last turn', () => {
  const patch = (file: string) => ({ file, range: [0, 1] as [number, number], newText: `old ${file}` });
  const turn = {
    turn: 3, files: ['scenes/a.html', 'talk.json'], beats: ['line.two'], elements: [{ id: 'eye', beat: 'line.two' }],
    excluded: [{ file: 'assets/x.png', reason: 'binary' }],
    inverse: { patches: [patch('scenes/a.html'), patch('talk.json')], digests: { 'scenes/a.html': 'a'.repeat(64), 'talk.json': 'b'.repeat(64) } },
  };

  test('a turn shows in the slice without its inverse and accept keeps it', () => {
    const { ctl, store, reverts } = setup();
    ctl.notification('claude.turn', turn);
    expect(store.state.claude.lastTurn).toEqual({
      turn: 3, status: 'review', files: turn.files, beats: turn.beats, elements: turn.elements, excluded: turn.excluded, reverted: [], conflicts: [],
    });
    ctl.acceptTurn(3);
    expect(store.state.claude.lastTurn?.status).toBe('accepted');
    expect(reverts).toEqual([]);
  });

  test('revert one file sends only its inverse, then revert all sends the rest', async () => {
    const { ctl, store, reverts } = setup();
    ctl.notification('claude.turn', turn);
    await ctl.revertTurn(3, 'talk.json');
    expect(reverts.map((r) => Object.keys(r.digests))).toEqual([['talk.json']]);
    expect(store.state.claude.lastTurn).toMatchObject({ status: 'review', reverted: ['talk.json'] });
    await expect(ctl.revertTurn(3, 'talk.json')).rejects.toThrow(/already reverted/);
    await ctl.revertTurn(3);
    expect(reverts.map((r) => r.patches.map((p) => p.file))).toEqual([['talk.json'], ['scenes/a.html']]);
    expect(store.state.claude.lastTurn).toMatchObject({ status: 'reverted', reverted: ['talk.json', 'scenes/a.html'] });
    await expect(ctl.revertTurn(3)).rejects.toThrow(/not waiting for review/);
  });

  test('a file changed since the turn is a conflict and the others still revert', async () => {
    const { ctl, store, reverts, changedSince } = setup();
    changedSince.add('scenes/a.html');
    ctl.notification('claude.turn', turn);
    await ctl.revertTurn(3);
    expect(reverts.map((r) => Object.keys(r.digests))).toEqual([['talk.json']]);
    expect(store.state.claude.lastTurn).toMatchObject({ status: 'review', reverted: ['talk.json'], conflicts: ['scenes/a.html'] });
    await expect(ctl.revertTurn(3, 'beats/none.js')).rejects.toThrow(/not one of turn 3/);
  });

  test('a file the turn lists without an inverse is refused, not marked reverted', async () => {
    const { ctl, store, reverts } = setup();
    ctl.notification('claude.turn', { ...turn, inverse: { patches: [patch('talk.json')], digests: { 'talk.json': 'b'.repeat(64) } } });
    await expect(ctl.revertTurn(3, 'scenes/a.html')).rejects.toThrow(/no inverse/);
    await expect(ctl.revertTurn(3)).rejects.toThrow(/no inverse/);
    expect(reverts).toEqual([]);
    expect(store.state.claude.lastTurn).toMatchObject({ status: 'review', reverted: [] });
  });

  test('without a revert option, reverting is refused and the turn stays under review', async () => {
    const { ctl, store, reverts } = setup({ canRevert: false });
    ctl.notification('claude.turn', turn);
    await expect(ctl.revertTurn(3)).rejects.toThrow(/not available/);
    expect(reverts).toEqual([]);
    expect(store.state.claude.lastTurn).toMatchObject({ status: 'review', reverted: [], conflicts: [] });
  });

  test('the changed elements are marked on the canvas and the marks are cleared on accept', () => {
    // Arrange
    const { ctl, marks } = setup();

    // Act
    ctl.notification('claude.turn', turn);
    const shown = [...marks];
    ctl.acceptTurn(3);

    // Assert
    expect(shown).toEqual([['eye']]);
    expect(marks).toEqual([['eye'], []]);
  });

  test('the marks are cleared once the whole turn is reverted, not after one file', async () => {
    const { ctl, marks } = setup();
    ctl.notification('claude.turn', turn);
    await ctl.revertTurn(3, 'talk.json');
    expect(marks.at(-1)).toEqual(['eye']);
    await ctl.revertTurn(3);
    expect(marks.at(-1)).toEqual([]);
  });

  test('the marks are re-sent to the canvas after a reload and not once cleared', async () => {
    // Arrange
    const store = new Store<AppState>({ ...initialState, editing: { ...initialState.editing, canEdit: true } });
    const sent: (readonly string[])[] = [];
    const bridge = { enable: async () => null, mark: async (ids: readonly string[]) => { sent.push(ids); } } as unknown as CanvasBridge;
    const editing = new EditingController({
      store, script: () => 'canvas.js', nativeUndo: () => {},
      canvas: { overlay: bridge, reload: () => {} }, sidecar: {},
    } as unknown as EditingOptions);

    // Act
    editing.mark(['eye']);
    editing.booted(bridge);
    await new Promise((r) => setTimeout(r, 0));
    const afterReload = [...sent];
    editing.mark([]);
    editing.booted(bridge);
    await new Promise((r) => setTimeout(r, 0));

    // Assert
    expect(afterReload).toEqual([['eye'], ['eye']]);
    expect(sent).toEqual([['eye'], ['eye'], []]);
  });

  test('opening another talk drops the turn under review', async () => {
    const { ctl, store, reverts, talk } = setup();
    const film = { path: join(talk, 'build/index.html'), root: talk, readOnly: false };
    ctl.opened({ root: talk, kind: 'beatFormat' }, film);
    ctl.notification('claude.turn', turn);
    ctl.closed();
    ctl.opened({ root: talk, kind: 'beatFormat' }, film);
    expect(store.state.claude.lastTurn).toBeNull();
    await expect(ctl.revertTurn(3)).rejects.toThrow(/not waiting for review/);
    expect(reverts).toEqual([]);
  });
});

describe('app requests', () => {
  test('app.state reports the hold, beat and pin', async () => {
    const { ctl } = setup();
    await expect(ctl.requestHandler('app.state', undefined)).resolves.toEqual({
      t: 13.5, playing: false, hold: 2, label: 'Second', beat: 'line.two', selection: [], pinned: false,
    });
  });

  test('app.goto seeks only when following and returns where the canvas is', async () => {
    const { ctl, seeks } = setup();
    ctl.chat.setFollowsClaude(false);
    await expect(ctl.requestHandler('app.goto', { t: 5 })).resolves.toEqual({ t: 13.5 });
    ctl.chat.setFollowsClaude(true);
    await expect(ctl.requestHandler('app.goto', { t: 5 })).resolves.toEqual({ t: 5 });
    expect(seeks).toEqual([5]);
  });

  test('bad params are invalid params and unknown methods are method not found', async () => {
    const { ctl } = setup();
    await expect(ctl.requestHandler('app.goto', { t: 'x' })).rejects.toMatchObject({ rpcError: { code: -32602 } });
    await expect(ctl.requestHandler('app.other', undefined)).rejects.toMatchObject({ rpcError: { code: -32601 } });
  });

  test('a permission card waits for the answer and a result denies what is still open', async () => {
    // Arrange
    const { ctl, store } = setup();
    const ask = { tool: 'Bash', title: 'T', summary: 's', reason: 'r', scope: 'x' };

    // Act
    const first = ctl.requestHandler('app.ask', ask);
    const second = ctl.requestHandler('app.ask', ask);
    const shown = store.state.claude.permissions.length;
    ctl.answer(store.state.claude.permissions[0]!.id, 'allowTalk');
    ctl.notification('claude.result', { cost: 0.1, totalCost: 0.1, usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, contextTokens: 900 }, sessionId: 's', durationMs: 1, turns: 1 });

    // Assert
    expect(shown).toBe(2);
    await expect(first).resolves.toEqual({ decision: 'allowTalk' });
    await expect(second).resolves.toEqual({ decision: 'deny' });
    expect(store.state.claude.permissions).toEqual([]);
    expect(store.state.claude.contextTokens).toBe(900);
  });

  test('canvasStateResult leaves hold fields out before the first hold', () => {
    const s: AppState = { ...initialState, document: { ...initialState.document, holds, duration: 20 }, playback: { t: 1, playing: true, selectedHold: null } };
    expect(canvasStateResult(s, false)).toEqual({ t: 1, playing: true, selection: [], pinned: true });
  });
});

describe('materials', () => {
  const open = (ctl: ClaudeController, talk: string) =>
    ctl.opened({ root: talk, kind: 'beatFormat' }, { path: join(talk, 'build/index.html'), root: talk, readOnly: false });

  test('opening a beat-format talk lists its materials and sets the attachment base', () => {
    // Arrange
    const { ctl, talk, base, store } = setup();

    // Act
    open(ctl, talk);
    ctl.chat.attach(join(base, 'paper/main.tex'));

    // Assert
    expect(store.state.claude.materials.map((m) => [m.key, m.exists])).toEqual([['missing', false], ['paper', true]]);
    expect(store.state.claude.attachments).toEqual(['../paper/main.tex']);
  });

  test('previews read text, serve images through sage-film and refuse unlisted paths', () => {
    const { ctl, talk, base, store } = setup();
    open(ctl, talk);
    ctl.showPreview(join(base, 'paper/main.tex'));
    expect(store.state.claude.preview).toMatchObject({ kind: 'text', text: '\\section{A}\n', truncated: false });
    ctl.showPreview(join(base, 'paper/fig.png'));
    expect(store.state.claude.preview).toMatchObject({ kind: 'image', url: expect.stringMatching(/^sage-film:\/\/t\d+\/fig\.png$/) });
    expect(() => ctl.showPreview(join(talk, 'talk.json'))).toThrow(/not one of the talk's materials/);
    expect(() => ctl.reveal('/etc/passwd')).toThrow();
  });

  test('closing the talk empties the tab and the preview', () => {
    const { ctl, talk, base, store, shell } = setup();
    open(ctl, talk);
    ctl.reveal(join(base, 'paper'));
    ctl.showPreview(join(base, 'paper/main.tex'));
    ctl.closed();
    expect(shell.revealed).toEqual([join(base, 'paper')]);
    expect(store.state.claude.materials).toEqual([]);
    expect(store.state.claude.preview).toBeNull();
  });
});

describe('materials access', () => {
  test('listed paths include entries and nested items but not missing entries', () => {
    const set = listedPaths([
      { key: 'a', path: 'a', absolutePath: '/a', exists: true, isDirectory: true, omitted: 0,
        items: [{ absolutePath: '/a/x', name: 'x', isDirectory: true, omitted: 0, children: [{ absolutePath: '/a/x/y', name: 'y', isDirectory: false, omitted: 0 }] }] },
      { key: 'b', path: 'b', absolutePath: '/b', exists: false, isDirectory: false, items: [], omitted: 0 },
    ]);
    expect([...set].sort()).toEqual(['/a', '/a/x', '/a/x/y']);
  });

  test('preview kinds go by extension and unknown files are sniffed', () => {
    expect([previewKind('a.PDF'), previewKind('b.jpeg'), previewKind('c.tex'), previewKind('Makefile'), previewKind('d.bin')])
      .toEqual(['pdf', 'image', 'text', 'text', undefined]);
    expect(looksLikeText(new TextEncoder().encode('plain words'))).toBe(true);
    expect(looksLikeText(new Uint8Array([0x50, 0x00, 0x41]))).toBe(false);
  });
});
