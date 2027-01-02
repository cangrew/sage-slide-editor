// The Claude controller with a fake sidecar client: notifications into the slice, the sidecar's
// app.* requests, following edited beats, materials and their preview.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { memoryStore } from '@sage/app-core/platform';
import { rpcFault, type SidecarClient } from '@sage/app-core/sidecar-client';
import { ErrorCode } from '@sage/app-core/sidecar-protocol';
import type { EditResult, Inverse } from '@sage/app-core/edit-protocol';
import type { Hold } from '@sage/app-core/talk-folder';
import { SpineSnapshot, type CanvasObject } from '@sage/app-core/inspector';
import { initialState, type AppState } from '../src/shared/state.ts';
import { Store } from '../src/main/state/store.ts';
import { FilmRoots } from '../src/main/films/film-roots.ts';
import { ClaudeController } from '../src/main/claude/claude-controller.ts';
import { commandSchema } from '../src/shared/commands.ts';
import { canvasStateResult, contextFor, plainText } from '../src/main/claude/chat-view.ts';
import { listedPaths, looksLikeText, previewKind } from '../src/main/claude/materials-access.ts';

const cleanup: (() => void)[] = [];
afterEach(() => { for (const c of cleanup.splice(0)) c(); });

const holds: Hold[] = [
  { index: 1, at: 5, label: 'Title', backup: false, beat: 'line.title' },
  { index: 2, at: 13.5, label: 'Second', backup: false, beat: 'line.two' },
];

const spine = SpineSnapshot.parse(JSON.stringify({ chapters: [{
  id: 'line', scene: 'scenes/line.html', beats: [
    { id: 'title', label: 'Title', builds: [{ sel: '#c5-eye', effect: 'in', t: 0 }, 'junk'] },
    { id: 'two', label: 'Second', builds: [{ sel: '.other', effect: 'in', t: 0 }, { sel: ' #c5-eye ', effect: 'out', t: 1 }] },
  ],
}] }));

const eye: CanvasObject = {
  id: 'c5-eye', tag: 'DIV', left: 120, top: 64.5, width: 320, height: 180, fontSize: 24, movable: true, editable: true,
  html: '<b>An eye</b> over <i>the</i>\n  replay log', made: 'app', root: 'c5',
};

function withSelection(selection: CanvasObject | null, selectedHold: number | null = 2): AppState {
  return {
    ...initialState, document: { ...initialState.document, holds, duration: 20 },
    playback: { t: 13.5, playing: false, selectedHold }, editing: { ...initialState.editing, selection },
  };
}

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
  const ctl = new ClaudeController({
    store, settings, client: async () => client, roots: new FilmRoots(), shell, ...(canRevert ? { revert } : {}),
    seek: (t) => { seeks.push(t); store.patch('playback', { t }); },
  });
  return { base, talk, store, calls, seeks, shell, settings, ctl, reverts, changedSince };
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
      t: 13.5, playing: false, hold: 2, label: 'Second', beat: 'line.two', selection: [], selectedHold: 2, pinned: false,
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

describe('talk_state selected', () => {
  test('no selection leaves selected out and keeps selection empty', () => {
    const r = canvasStateResult(withSelection(null), true, spine);
    expect(r.selection).toEqual([]);
    expect(r).not.toHaveProperty('selected');
  });

  test('the selected object carries its id, tag, scene, root, box, text and made', () => {
    const r = canvasStateResult(withSelection(eye), true, spine);
    expect(r.selection).toEqual(['c5-eye']);
    expect(r.selected?.[0]).toMatchObject({
      id: 'c5-eye', tag: 'div', scene: 'line', root: 'c5',
      box: { x: 120, y: 64.5, w: 320, h: 180 }, text: 'An eye over the replay log', made: 'app',
    });
  });

  test('a multi-selection lists and describes every member, in the set order', () => {
    const box: CanvasObject = { id: 'c5-box', tag: 'IMG', left: 5, top: 6, width: 7, height: 8, fontSize: 16, movable: true, editable: false, root: 'c5' };
    const s = withSelection(eye);
    const r = canvasStateResult({ ...s, editing: { ...s.editing, multi: [box, eye] } }, true, spine);
    expect(r.selection).toEqual(['c5-box', 'c5-eye']);
    expect(r.selected?.map((o) => o.id)).toEqual(['c5-box', 'c5-eye']);
    expect(r.selected?.[0]).toMatchObject({ tag: 'img', scene: 'line', root: 'c5', box: { x: 5, y: 6, w: 7, h: 8 } });
    expect(r.selected?.[1]).toMatchObject({ text: 'An eye over the replay log', made: 'app' });
  });

  test('html is stripped of tags and capped at 200 chars', () => {
    const long = { ...eye, html: `<p>${'a'.repeat(150)}<br><span class="x">${'b'.repeat(150)}</span></p>` };
    const text = canvasStateResult(withSelection(long), true, spine).selected?.[0]?.text ?? '';
    expect(text).toHaveLength(200);
    expect(text).not.toMatch(/[<>]/);
    expect(text.startsWith(`${'a'.repeat(150)} b`)).toBe(true);
    expect(plainText('An <b>eye</b>, &amp; a log')).toBe('An eye, & a log');
  });

  test('the scene follows the object root, not the hold at t', () => {
    const two = SpineSnapshot.parse(JSON.stringify({ chapters: [{ id: 'c5', scene: 'scenes/eye.html', beats: [] }, ...spine.chapters] }));
    const at = (o: CanvasObject, t: number) => canvasStateResult({ ...withSelection(o), playback: { t, playing: false, selectedHold: null } }, true, two).selected?.[0]?.scene;
    expect(at({ ...eye, root: '' }, 13.5)).toBe('');
    expect(at(eye, 13.5)).toBe('eye');
    expect(at(eye, 0)).toBe('eye');
    expect(at({ ...eye, root: 'c9' }, 13.5)).toBe('line');
  });

  test('plainText drops raw-text elements, spaces table cells and never ends in half a surrogate pair', () => {
    expect(plainText('<style>.a{color:red}</style>Hi<script>x()</script>')).toBe('Hi');
    expect(plainText('<table><tr><td>a</td><td>b</td></tr></table>')).toBe('a b');
    expect(plainText(`${'a'.repeat(199)}\u{1F600}`)).toBe('a'.repeat(199));
  });

  test('an object without text, made or root leaves text and made out', () => {
    const img = { id: 'pic', tag: 'IMG', left: 0, top: 0, width: 10, height: 10, fontSize: 16, movable: true, editable: false };
    const o = canvasStateResult(withSelection(img), true).selected?.[0];
    expect(o).toEqual({ id: 'pic', tag: 'img', scene: '', root: '', box: { x: 0, y: 0, w: 10, h: 10 } });
  });

  test('selectedHold reports the inspector hold even when it differs from the hold at t', () => {
    const r = canvasStateResult(withSelection(eye, 1), true, spine);
    expect(r.hold).toBe(2);
    expect(r.selectedHold).toBe(1);
    expect(canvasStateResult(withSelection(eye, null), true, spine)).not.toHaveProperty('selectedHold');
  });

  test('builds lists every beat step whose sel targets the object, by beat ref and index', () => {
    const o = canvasStateResult(withSelection(eye), true, spine).selected?.[0];
    expect(o?.builds).toEqual([{ beat: 'line.title', index: 0 }, { beat: 'line.two', index: 1 }]);
    expect(canvasStateResult(withSelection({ ...eye, id: 'none' }), true, spine).selected?.[0]).not.toHaveProperty('builds');
  });

  test('the controller reads the spine from its option for app.state', async () => {
    const store = new Store<AppState>(withSelection(eye));
    const ctl = new ClaudeController({
      store, settings: memoryStore(), client: async () => ({}) as SidecarClient, roots: new FilmRoots(),
      shell: { reveal: () => {}, open: async () => '' }, seek: () => {}, spine: () => spine,
    });
    const r = await ctl.requestHandler('app.state', undefined) as { selected: { scene: string }[] };
    expect(r.selected[0]?.scene).toBe('line');
  });
});

describe('context chip', () => {
  const select = (store: Store<AppState>, o: CanvasObject | null) => {
    store.patch('editing', { selection: o });
    store.flush();
  };

  test('contextFor names the selection and the inspector hold, and is none without a selection', () => {
    expect(contextFor(withSelection(eye, 1))).toEqual({ selection: ['c5-eye'], beat: 'line.title', hold: 1, label: 'Title' });
    expect(contextFor(withSelection(eye, null))).toEqual({ selection: ['c5-eye'], beat: 'line.two', hold: 2, label: 'Second' });
    expect(contextFor(withSelection(null))).toBeUndefined();
  });

  test('a selection change updates the chip', () => {
    const { store } = setup();
    expect(store.state.claude.context).toBeUndefined();
    select(store, eye);
    expect(store.state.claude.context).toEqual({ selection: ['c5-eye'], beat: 'line.two', hold: 2, label: 'Second' });
    store.patch('playback', { selectedHold: 1 });
    store.flush();
    expect(store.state.claude.context?.beat).toBe('line.title');
    select(store, null);
    expect(store.state.claude.context).toBeUndefined();
  });

  test('removing the chip hides it and the next message carries no context', async () => {
    const { ctl, store, calls } = setup();
    select(store, eye);
    ctl.chat.removeContext();
    expect(store.state.claude.context).toBeUndefined();
    await ctl.send('Fix it');
    expect(calls[0]?.params).not.toHaveProperty('context');
  });

  test('a new selection restores the chip after it was removed', async () => {
    const { ctl, store, calls } = setup();
    select(store, eye);
    ctl.chat.removeContext();
    select(store, { ...eye, id: 'c5-lid' });
    expect(store.state.claude.context?.selection).toEqual(['c5-lid']);
    await ctl.send('Fix it');
    expect(calls[0]?.params).toMatchObject({ context: { selection: ['c5-lid'], beat: 'line.two' } });
  });

  test('a removed chip stays removed while the selection stays, whatever the hold does', async () => {
    const { ctl, store, calls } = setup();
    select(store, eye);
    ctl.chat.removeContext();
    store.patch('playback', { selectedHold: 1 });
    store.flush();
    store.patch('playback', { selectedHold: null, t: 0 });
    store.flush();
    expect(store.state.claude.context).toBeUndefined();
    await ctl.send('Fix it');
    expect(calls[0]?.params).not.toHaveProperty('context');
  });

  test('the chip is not worked out again when none of its inputs moved', () => {
    const { ctl, store } = setup();
    select(store, eye);
    const spy = vi.spyOn(ctl.chat, 'setContext');
    store.patch('playback', { playing: true });
    store.flush();
    ctl.chat.setDraft('hi');
    store.flush();
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('ask about', () => {
  const selected = () => {
    const r = setup();
    r.store.patch('editing', { selection: eye });
    r.store.flush();
    return r;
  };
  const lock = { beat: 'line.title', method: 'B.in', sel: '#c5-eye', reason: 'a JS helper', file: 'beats/line.js', line: 42 };

  test('each topic prefills its draft', () => {
    const { ctl, store } = selected();
    const draftFor = (p: Parameters<ClaudeController['askAbout']>[0]) => { ctl.askAbout(p); return store.state.claude.draft; };
    expect(draftFor({})).toBe('Change #c5-eye in line.two so that ');
    expect(draftFor({ topic: 'beat', beat: 'line.title' })).toBe('Change the beat line.title so that ');
    expect(draftFor({ topic: 'turn' })).toBe('You changed #c5-eye in line.two. About that change: ');
    expect(draftFor({ topic: 'motion' })).toBe('Change the motion of #c5-eye in line.two so that ');
    expect(draftFor({ topic: 'cue', cue: lock }))
      .toBe('The B.in cue on #c5-eye in line.title (beats/line.js:42) is locked: a JS helper. Change it so that ');
    expect(draftFor({ topic: 'preset' })).toBe('Create an animation preset that ');
    expect(draftFor({ topic: 'preset', id: 'c5-eye' })).toBe('Create an animation preset for #c5-eye that ');
  });

  test('a preset draft names the category', () => {
    const { ctl, store } = setup();
    ctl.askAbout({ topic: 'preset', category: 'entrance' });
    expect(store.state.claude.draft).toBe('Create a preset in the entrance category that ');
    expect(store.state.claude.context).toEqual({ selection: [], topic: 'preset' });
  });

  test('a passed draft overrides the default', () => {
    const { ctl, store } = selected();
    ctl.askAbout({ topic: 'preset', category: 'exit', draft: 'Create a exit preset that fades' });
    expect(store.state.claude.draft).toBe('Create a exit preset that fades');
  });

  test('the context is pinned with the id, beat, hold and topic and outlives a new selection', async () => {
    const { ctl, store, calls } = selected();
    ctl.askAbout({ id: 'c5-lid', topic: 'cue', cue: lock });
    store.patch('editing', { selection: { ...eye, id: 'other' } });
    store.flush();
    const pinned = { selection: ['c5-lid'], beat: 'line.title', hold: 1, label: 'Title', topic: 'cue' };
    expect(store.state.claude.context).toEqual(pinned);
    expect(store.state.claude.contextPinned).toBe(true);
    await ctl.chat.send();
    expect(calls[0]?.params).toMatchObject({ context: pinned });
  });

  test('focusRequest increments on every ask', () => {
    const { ctl, store } = setup();
    expect(store.state.claude.focusRequest).toBe(0);
    ctl.askAbout({ beat: 'line.two' });
    ctl.askAbout({ beat: 'line.two' });
    expect(store.state.claude.focusRequest).toBe(2);
  });

  test('a beat from the chip keeps the hold the chip showed, even a later hold of that beat', () => {
    const { ctl, store } = selected();
    store.patch('document', { holds: [...holds, { index: 3, at: 16, label: 'Third', backup: false, beat: 'line.two' }] });
    store.patch('playback', { selectedHold: 3 });
    store.flush();
    ctl.askAbout({});
    expect(store.state.claude.context).toEqual({ selection: ['c5-eye'], beat: 'line.two', hold: 3, label: 'Third', topic: 'element' });
  });

  test('a beat ask leaves the selected element out of the context and the draft', () => {
    const { ctl, store } = selected();
    ctl.askAbout({ topic: 'beat', beat: 'line.title' });
    expect(store.state.claude.context).toEqual({ selection: [], beat: 'line.title', hold: 1, label: 'Title', topic: 'beat' });
    ctl.askAbout({ beat: 'line.title' });
    expect(store.state.claude.context?.topic).toBe('beat');
    expect(store.state.claude.draft).toBe('Change the beat line.title so that ');
  });
});

describe('ask about command', () => {
  const parse = (p: Record<string, unknown>) => commandSchema.safeParse({ type: 'claude.askAbout', ...p }).success;
  const cue = { beat: 'line.title', method: 'B.in', sel: '#c5-eye', reason: 'a JS helper', file: 'beats/line.js', line: 42 };

  test('a full payload is accepted', () => {
    expect(parse({ id: 'c5-eye', beat: 'line.two', topic: 'cue', cue, category: 'entrance', draft: 'Hi' })).toBe(true);
  });

  test('an unknown cue key, a bad topic and a line without its file are refused', () => {
    expect(parse({ cue: { ...cue, kind: 'js' } })).toBe(false);
    expect(parse({ topic: 'slide' })).toBe(false);
    expect(parse({ cue: { method: 'B.in', sel: '#x', line: 42 } })).toBe(false);
  });

  test('an id the context would drop is refused, as is a selector-style id', () => {
    expect(parse({ id: 'a b' })).toBe(false);
    expect(parse({ id: 'a>b' })).toBe(false);
    expect(parse({ id: '#c5-eye' })).toBe(false);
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
