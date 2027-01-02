// The chat pane's model, driven by the recorded live session tests/claude/caption-frame.ndjson
// (the same file the sidecar's replay test uses): its `send` lines go through ClaudeChat.send,
// its `notify` lines are the notifications the sidecar sent the app (port of ClaudeChatTests.swift).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClaudeChat, EDITING_TOOLS, MODEL_KEY, entryId, type ChatState, type ToolRow } from '../src/claude-chat.ts';
import { ClaudeNotification, EFFORTS, type SendContext, type SendParams, type AskParams } from '../src/claude-protocol.ts';
import type { JSONValue } from '../src/json.ts';
import { decodeMessage } from '../src/rpc.ts';
import { memoryStore, type KeyValueStore } from '../src/platform.ts';
import { fixtureText, repoRoot, rpcDir } from './support/fixtures.ts';

interface RecordedLine { kind?: string; text?: string; method?: string; params?: JSONValue }

function recording(): RecordedLine[] {
  const text = readFileSync(join(repoRoot, 'tests/claude/caption-frame.ndjson'), 'utf8');
  return text.split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as RecordedLine);
}

/** A chat whose sends are recorded. */
function recordingChat(store?: KeyValueStore) {
  const chat = new ClaudeChat(store);
  const sent: SendParams[] = [];
  chat.commands = { send: async (p) => { sent.push(p); }, interrupt: async () => {}, reset: async () => {} };
  return { chat, sent };
}

const tool = (t: Partial<ToolRow> & Pick<ToolRow, 'id' | 'name' | 'status'>): JSONValue => ({ summary: '', ...t }) as JSONValue;

/** Plays the recording into a chat; returns the chat, what it sent, and the beats it followed. */
async function play() {
  const { chat, sent } = recordingChat();
  const followed: string[] = [];
  chat.onEditedBeat = (b) => followed.push(b);
  for (const line of recording()) {
    if (line.kind === 'send' && line.text !== undefined) {
      chat.setDraft(line.text);
      await chat.send();
    } else if (line.kind === 'notify' && line.method !== undefined) {
      chat.apply(line.method, line.params);
    }
  }
  return { chat, sent: sent.map((s) => s.text), followed };
}

describe('ClaudeChat', () => {
  it('builds the transcript from the recorded session', async () => {
    const { chat, sent, followed } = await play();
    const s = chat.state;
    expect(sent).toHaveLength(2);
    const kinds = s.entries.map((e) => (e.kind === 'tool' ? `${e.row.name}:${e.row.status}` : e.kind === 'assistant' ? 'text' : e.kind));
    expect(kinds[0]).toBe('user');
    expect(kinds.filter((k) => k === 'user')).toHaveLength(2);
    expect(kinds).toContain('Edit:done');
    expect(kinds).toContain('talk_frame:done');
    expect(kinds.some((k) => k.endsWith(':running')), `every row finished: ${kinds.join(',')}`).toBe(false);
    expect(kinds.at(-1)).toBe('text');
    // Rows are updated in place, not duplicated.
    const rowIds = s.entries.flatMap((e) => (e.kind === 'tool' ? [e.row.id] : []));
    expect(new Set(rowIds).size).toBe(rowIds.length);
    const edit = s.entries.flatMap((e) => (e.kind === 'tool' && e.row.name === 'Edit' ? [e.row] : []))[0];
    expect(edit?.path).toBe('scenes/line.html');
    expect(edit?.beat).toBe('line.title');
    expect(followed).toStrictEqual(['line.title']);
    expect(s.lastEditedBeat).toBe('line.title');
    // The final answer streamed into one assistant entry.
    const last = s.entries.at(-1);
    expect(last?.kind === 'assistant' && last.text.includes('caption is visible')).toBe(true);
    expect(s.phase).toBe('idle');
    expect(s.model).toBe('claude-opus-5-5');
    expect(s.skillLoaded).toBe(true);
    expect(s.sessionCost).toBeGreaterThan(0.2);
    expect(s.sessionCost).toBeLessThan(0.3);
    expect(s.lastCost ?? 0).toBeGreaterThan(0);
    expect(s.lastCost ?? 1).toBeLessThan(s.sessionCost);
    expect(s.contextTokens ?? 0).toBeGreaterThan(1000);
    expect(new Set(s.entries.map(entryId)).size).toBe(s.entries.length);
  });

  const turnFixture = (): JSONValue | undefined =>
    decodeMessage(fixtureText('claude.turn.notification.json', join(rpcDir, 'claude'))).params;

  it('puts a claude.turn up for review and moves it through accept, revert and conflict', () => {
    const chat = new ClaudeChat();
    chat.apply(ClaudeNotification.turn, turnFixture());
    const t = chat.state.lastTurn;
    expect(t?.status).toBe('review');
    expect(t?.turn.turn).toBe(3);
    expect(t).toMatchObject({ reverted: [], conflicts: [] });
    expect(chat.reviewTurn).toBe(t);

    chat.markConflict(3, ['beats/line.js']);
    chat.markReverted(3, ['scenes/line.html']);
    expect(chat.state.lastTurn).toMatchObject({ status: 'review', reverted: ['scenes/line.html'], conflicts: ['beats/line.js'] });
    expect(t?.reverted).toStrictEqual([]); // The old snapshot is untouched.

    const before = chat.state;
    chat.markReverted(3, ['not-in-turn.js']); // Foreign paths are dropped.
    chat.markReverted(3, []);
    chat.markConflict(3, ['scenes/line.html']); // Already reverted, so no conflict.
    expect(chat.state).toBe(before);

    chat.markReverted(3, ['beats/line.js']);
    expect(chat.state.lastTurn).toMatchObject({ status: 'reverted', reverted: ['scenes/line.html', 'beats/line.js'], conflicts: [] });
    expect(chat.reviewTurn).toBeUndefined();
    chat.accept(3); // A reverted turn stays reverted.
    expect(chat.state.lastTurn?.status).toBe('reverted');
  });

  it('accepts a turn, and ignores marks and undecodable turns', () => {
    const chat = new ClaudeChat();
    chat.accept(3);
    chat.markReverted(3, ['a']);
    chat.apply(ClaudeNotification.turn, { turn: 'x' });
    expect(chat.state.lastTurn).toBeUndefined();
    chat.apply(ClaudeNotification.turn, turnFixture());
    chat.accept(2); // Another turn's accept is ignored.
    expect(chat.state.lastTurn?.status).toBe('review');
    chat.accept(3);
    expect(chat.state.lastTurn?.status).toBe('accepted');
    const accepted = chat.state;
    chat.markReverted(3, ['scenes/line.html']);
    chat.markConflict(3, ['beats/line.js']);
    expect(chat.state).toBe(accepted);
    chat.clear();
    expect(chat.state.lastTurn).toBeUndefined();
  });

  it('replaces an unreviewed turn with a later one', () => {
    const chat = new ClaudeChat();
    chat.apply(ClaudeNotification.turn, turnFixture());
    chat.markConflict(3, ['beats/line.js']);
    const later = { ...(turnFixture() as Record<string, JSONValue>), turn: 4, files: ['talk.json'] };
    chat.apply(ClaudeNotification.turn, later);
    expect(chat.state.lastTurn).toMatchObject({ status: 'review', reverted: [], conflicts: [] });
    expect(chat.state.lastTurn?.turn).toMatchObject({ turn: 4, files: ['talk.json'] });
  });

  it('ignores marks for a turn that a later one replaced', () => {
    const chat = new ClaudeChat();
    chat.apply(ClaudeNotification.turn, turnFixture());
    chat.apply(ClaudeNotification.turn, { ...(turnFixture() as Record<string, JSONValue>), turn: 4, files: ['beats/line.js'] });
    const later = chat.state;
    chat.markReverted(3, ['beats/line.js']);
    chat.markConflict(3, ['beats/line.js']);
    chat.accept(3);
    expect(chat.state).toBe(later);
    expect(chat.reviewTurn?.turn.turn).toBe(4);
  });

  it('does not revert a turn with no files on a mark', () => {
    const chat = new ClaudeChat();
    chat.apply(ClaudeNotification.turn, { ...(turnFixture() as Record<string, JSONValue>), files: [] });
    chat.markReverted(3, []);
    chat.markReverted(3, ['anything']);
    expect(chat.state.lastTurn).toMatchObject({ status: 'review', reverted: [] });
  });

  it('does not follow edits while the canvas is pinned', () => {
    const chat = new ClaudeChat();
    const followed: string[] = [];
    chat.onEditedBeat = (b) => followed.push(b);
    chat.setFollowsClaude(false);
    chat.apply(ClaudeNotification.tool, tool({ id: 't1', name: 'Edit', summary: 'beats/line.js', status: 'done', path: 'beats/line.js', beat: 'line.fifteen' }));
    expect(followed).toStrictEqual([]);
    expect(chat.state.lastEditedBeat).toBe('line.fifteen');
    // A talk_frame with a beat is not an edit.
    chat.setFollowsClaude(true);
    chat.apply(ClaudeNotification.tool, tool({ id: 't2', name: 'talk_frame', summary: 'beat x', status: 'done', beat: 'line.title' }));
    expect(followed).toStrictEqual([]);
    expect(EDITING_TOOLS.has('talk_frame')).toBe(false);
  });

  /** talk_insert_beat / talk_set_notes rows name the beat they changed: the canvas follows them like file edits. */
  it('follows spine tool rows', () => {
    const chat = new ClaudeChat();
    const followed: string[] = [];
    chat.onEditedBeat = (b) => followed.push(b);
    const summary = 'numbers "Two numbers" after results.overview';
    chat.apply(ClaudeNotification.tool, tool({ id: 'tu9', name: 'talk_insert_beat', summary, status: 'running' }));
    expect(followed).toStrictEqual([]);
    chat.apply(ClaudeNotification.tool, tool({ id: 'tu9', name: 'talk_insert_beat', summary, status: 'done', detail: 'Inserted beat results.numbers', beat: 'results.numbers' }));
    chat.apply(ClaudeNotification.tool, tool({ id: 'tu10', name: 'talk_set_notes', summary: '39', status: 'done', beat: 'results.overview' }));
    expect(followed).toStrictEqual(['results.numbers', 'results.overview']);
    expect(chat.state.lastEditedBeat).toBe('results.overview');
    expect(chat.state.entries).toHaveLength(2);
  });

  it('queues permission cards and resolves them', async () => {
    const chat = new ClaudeChat();
    const ask = decodeMessage(fixtureText('claude/app.ask.request.json', rpcDir)).params as unknown as AskParams;
    const first = chat.ask(ask);
    const second = chat.ask({ tool: 'Write', title: 'Write notes', summary: '/tmp/x', reason: 'outside', scope: 'Write in /tmp' });
    expect(chat.state.permissions).toHaveLength(2);
    expect(chat.pendingPermission?.ask).toStrictEqual(ask);
    chat.answer(undefined, 'allowTalk');
    expect(await first).toBe('allowTalk');
    expect(chat.pendingPermission?.ask.tool).toBe('Write');
    // The request ended (here: an interrupt) while a card was open: it counts as deny.
    chat.apply(ClaudeNotification.result, {
      cost: 0.01, totalCost: 0.01,
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, contextTokens: 10 },
      sessionId: 's', durationMs: 5, turns: 1, error: { kind: 'interrupted', message: 'Stopped.' },
    });
    expect(await second).toBe('deny');
    expect(chat.state.permissions).toStrictEqual([]);
    expect(chat.state.entries.at(-1)).toMatchObject({ kind: 'notice', text: 'Stopped.', isError: false });
    // Answering with nothing pending, or an unknown card, does nothing.
    chat.answer(undefined, 'allow');
    chat.answer(999, 'allow');
  });

  it('sends the effort and remembers nothing about it', async () => {
    const { chat, sent } = recordingChat();
    expect(chat.state.effort).toBe('high');
    chat.setDraft('first');
    await chat.send();
    chat.setEffort('max');
    chat.setDraft('second');
    await chat.send();
    expect(sent.map((s) => s.effort)).toStrictEqual(['high', 'max']);
    expect(sent.map((s) => s.text)).toStrictEqual(['first', 'second']);
    expect(EFFORTS).toStrictEqual(['low', 'medium', 'high', 'xhigh', 'max']);
  });

  it('sends the chosen model and remembers it', async () => {
    const store = memoryStore();
    const { chat, sent } = recordingChat(store);
    expect(chat.state.chosenModel).toBe('claude-opus-5-5');
    chat.setDraft('first');
    await chat.send();
    chat.setChosenModel('claude-fable-5-1');
    chat.setDraft('second');
    await chat.send();
    expect(sent.map((s) => s.model)).toStrictEqual(['claude-opus-5-5', 'claude-fable-5-1']);
    expect(store.get(MODEL_KEY)).toBe('claude-fable-5-1');
    expect(new ClaudeChat(store).state.chosenModel).toBe('claude-fable-5-1'); // the next window starts on it
    expect(new ClaudeChat().state.chosenModel).toBe('claude-opus-5-5');
    expect(new ClaudeChat(memoryStore({ [MODEL_KEY]: 'gpt-4' })).state.chosenModel).toBe('claude-opus-5-5');
  });

  it('shows a failed send', async () => {
    const chat = new ClaudeChat();
    chat.commands = { send: async () => { throw new Error('down'); }, interrupt: async () => {}, reset: async () => {} };
    chat.setDraft('  hello  ');
    expect(chat.canSend).toBe(true);
    await chat.send();
    expect(chat.state.draft).toBe('');
    expect(chat.state.phase).toBe('error');
    expect(chat.state.entries).toHaveLength(2);
    expect(chat.state.entries[0]).toMatchObject({ kind: 'user', text: 'hello' });
    expect(chat.state.entries[1]).toMatchObject({ kind: 'notice', text: 'Could not send: down', isError: true });
    chat.commands = { send: async () => Promise.reject('plain'), interrupt: async () => {}, reset: async () => {} };
    chat.setDraft('again');
    await chat.send();
    expect(chat.state.entries.at(-1)).toMatchObject({ text: 'Could not send: plain' });
  });

  it('cannot send an empty draft or without commands', async () => {
    const chat = new ClaudeChat();
    expect(chat.canSend).toBe(false);
    chat.setDraft('hi');
    expect(chat.canSend).toBe(false);
    await chat.send();
    expect(chat.state.entries).toStrictEqual([]);
    const { chat: withCommands, sent } = recordingChat();
    withCommands.setDraft('   ');
    expect(withCommands.canSend).toBe(false);
    await withCommands.send();
    expect(sent).toStrictEqual([]);
  });

  it('applies status notifications', () => {
    const chat = new ClaudeChat();
    chat.apply('claude.status', { state: 'starting', message: 'Resuming the conversation' });
    expect(chat.isBusy).toBe(true);
    expect(chat.state.statusMessage).toBe('Resuming the conversation');
    chat.apply('claude.status', { state: 'running', sessionId: 's1', model: 'm', skillLoaded: false });
    expect(chat.state).toMatchObject({ phase: 'running', sessionId: 's1', model: 'm', skillLoaded: false, statusMessage: 'Resuming the conversation' });
    chat.apply('claude.status', { state: 'error', message: 'It broke' });
    expect(chat.isBusy).toBe(false);
    expect(chat.state.entries).toStrictEqual([{ kind: 'notice', id: 1, text: 'It broke', isError: true }]);
    chat.apply('claude.status', { state: 'idle' });
    expect(chat.state.statusMessage).toBeUndefined();
    expect(chat.state).toMatchObject({ sessionId: 's1', model: 'm', skillLoaded: false });
  });

  it('streams deltas into one assistant entry, trimming leading newlines of a new one', () => {
    const chat = new ClaudeChat();
    chat.apply('claude.delta', { text: '\n\nHello' });
    chat.apply('claude.delta', { text: ', world' });
    chat.apply('claude.tool', tool({ id: 'x', name: 'Read', status: 'running' }));
    chat.apply('claude.delta', { text: '\nNext' });
    expect(chat.state.entries.map((e) => (e.kind === 'assistant' ? e.text : e.kind))).toStrictEqual(['Hello, world', 'tool', 'Next']);
  });

  it('ignores unknown methods and undecodable params', () => {
    const chat = new ClaudeChat();
    const seen: ChatState[] = [];
    chat.subscribe((s) => seen.push(s));
    chat.apply('claude.unknown', {});
    chat.apply('claude.status', { state: 'bogus' });
    chat.apply('claude.status', undefined);
    chat.apply('claude.delta', { text: 5 });
    chat.apply('claude.tool', { id: 'x' });
    chat.apply('claude.result', { cost: 1 });
    expect(seen).toStrictEqual([]);
    expect(chat.state.entries).toStrictEqual([]);
  });

  it('keeps the context size when a result reports none, and shows non-interrupt errors as errors', () => {
    const chat = new ClaudeChat();
    const result = (contextTokens: number, error?: { kind: 'budget'; message: string }) => ({
      cost: 1, totalCost: 2, sessionId: 's', durationMs: 1, turns: 1,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, contextTokens },
      ...(error ? { error } : {}),
    });
    chat.apply('claude.result', result(500));
    chat.apply('claude.result', result(0, { kind: 'budget', message: 'Stopped: budget' }));
    expect(chat.state.contextTokens).toBe(500);
    expect(chat.state.entries.at(-1)).toMatchObject({ kind: 'notice', isError: true });
  });

  it('stops, starts a new conversation and clears', async () => {
    const { chat } = recordingChat();
    const calls: string[] = [];
    chat.commands = {
      send: async () => {}, interrupt: async () => { calls.push('interrupt'); }, reset: async () => { calls.push('reset'); },
    };
    chat.setDraft('hi');
    await chat.send();
    chat.apply('claude.tool', tool({ id: 't', name: 'Edit', status: 'done', beat: 'a.b' }));
    chat.apply('claude.result', {
      cost: 1, totalCost: 2, sessionId: 's', durationMs: 1, turns: 1,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, contextTokens: 9 },
    });
    chat.apply(ClaudeNotification.turn, turnFixture());
    const pending = chat.ask({ tool: 'Bash', title: 't', summary: 's', reason: 'r', scope: 'Bash: ls' });
    await chat.stop();
    await chat.newConversation();
    expect(calls).toStrictEqual(['interrupt', 'reset']);
    expect(await pending).toBe('deny');
    expect(chat.state).toMatchObject({ entries: [], lastCost: undefined, contextTokens: undefined, lastEditedBeat: undefined, lastTurn: undefined, sessionCost: 2 });

    chat.toggleExpanded('t1');
    chat.toggleExpanded('t2');
    chat.toggleExpanded('t1');
    expect([...chat.state.expanded]).toStrictEqual(['t2']);
    chat.attach('/a/b.txt');
    const pending2 = chat.ask({ tool: 'Bash', title: 't', summary: 's', reason: 'r', scope: 'Bash: ls' });
    chat.clear();
    expect(await pending2).toBe('deny');
    expect(chat.state).toMatchObject({ entries: [], phase: 'idle', sessionCost: 0, attachments: [] });
    expect(chat.state.expanded.size).toBe(0);
  });

  it('survives a failing interrupt or reset and does nothing without commands', async () => {
    const chat = new ClaudeChat();
    await chat.stop();
    await chat.newConversation();
    chat.commands = { send: async () => {}, interrupt: async () => { throw new Error('x'); }, reset: async () => { throw new Error('y'); } };
    chat.apply('claude.delta', { text: 'hi' });
    await chat.stop();
    await chat.newConversation();
    expect(chat.state.entries).toStrictEqual([]);
  });

  it('notifies subscribers until they unsubscribe', () => {
    const chat = new ClaudeChat();
    const drafts: string[] = [];
    const off = chat.subscribe((s) => drafts.push(s.draft));
    chat.setDraft('a');
    off();
    chat.setDraft('b');
    expect(drafts).toStrictEqual(['a']);
  });
  describe('context', () => {
    const box: SendContext = { selection: ['#box'], beat: 'intro.title' };
    const other: SendContext = { selection: ['#eye'], beat: 'tools.rr', hold: 2 };

    async function say(chat: ClaudeChat, text: string): Promise<void> {
      chat.setDraft(text);
      await chat.send();
    }

    it('starts without a context and sends none', async () => {
      const { chat, sent } = recordingChat();
      expect(chat.state).toMatchObject({ context: undefined, contextPinned: false, contextDismissed: false });
      await say(chat, 'plain');
      expect(sent[0]).not.toHaveProperty('context');
      expect(chat.state.entries[0]).not.toHaveProperty('context');
    });

    it('follows the selection, and a dismissal lasts until the context changes', async () => {
      const { chat, sent } = recordingChat();
      chat.setContext(box);
      expect(chat.state.context).toStrictEqual(box);
      await say(chat, 'one');
      expect(sent[0]?.context).toStrictEqual(box);
      expect(chat.state.entries[0]).toMatchObject({ kind: 'user', text: 'one', context: box });

      chat.removeContext();
      expect(chat.state).toMatchObject({ context: box, contextDismissed: true });
      await say(chat, 'two');
      expect(sent[1]).not.toHaveProperty('context');
      expect(chat.state.entries.at(-1)).not.toHaveProperty('context');

      chat.setContext({ selection: ['#box'], beat: 'intro.title' }); // the same selection again
      expect(chat.state.contextDismissed).toBe(true);
      chat.setContext(other); // a new selection restores the chip
      expect(chat.state).toMatchObject({ context: other, contextDismissed: false });
      await say(chat, 'three');
      expect(sent[2]?.context).toStrictEqual(other);

      chat.removeContext();
      chat.setContext(undefined);
      expect(chat.state).toMatchObject({ context: undefined, contextDismissed: false });
      await say(chat, 'four');
      expect(sent[3]).not.toHaveProperty('context');
    });

    it('a pinned context overrides the selection until it is sent or removed', async () => {
      const { chat, sent } = recordingChat();
      chat.setContext(box);
      chat.removeContext();
      chat.pinContext(other);
      expect(chat.state).toMatchObject({ context: other, contextPinned: true, contextDismissed: false });
      chat.setContext(box);
      chat.setContext(undefined);
      expect(chat.state.context).toStrictEqual(other);
      await say(chat, 'about this');
      expect(sent[0]?.context).toStrictEqual(other);
      expect(chat.state.contextPinned).toBe(false);
      chat.setContext(box);
      expect(chat.state.context).toStrictEqual(box);

      chat.pinContext(other);
      chat.removeContext();
      expect(chat.state).toMatchObject({ contextPinned: false, contextDismissed: true });
      await say(chat, 'none');
      expect(sent[1]).not.toHaveProperty('context');
      chat.setContext(box);
      expect(chat.state).toMatchObject({ context: box, contextDismissed: false });
    });

    it('sending a pin restores the selection that changed under it', async () => {
      const { chat, sent } = recordingChat();
      const preset: SendContext = { selection: [], topic: 'preset' };
      chat.setContext({ selection: ['#a'] });
      chat.pinContext(preset);
      chat.setContext({ selection: ['#b'] });
      expect(chat.state.context).toStrictEqual(preset);
      await say(chat, 'one');
      expect(sent[0]?.context).toStrictEqual(preset);
      expect(chat.state).toMatchObject({ context: { selection: ['#b'] }, contextPinned: false, contextDismissed: false });
      await say(chat, 'two');
      expect(sent[1]?.context).toStrictEqual({ selection: ['#b'] });
    });

    it('drops ids the sidecar refuses and caps the selection', async () => {
      const { chat, sent } = recordingChat();
      const many = Array.from({ length: 65 }, (_, i) => `#e${i}`);
      chat.setContext({ selection: ['', 'a b', 'x>y', ...many] });
      await say(chat, 'hi');
      expect(sent[0]?.context?.selection).toStrictEqual(many.slice(0, 64));
      chat.pinContext({ selection: ['', '#p'], topic: 'cue' });
      await say(chat, 'pinned');
      expect(sent[1]?.context).toStrictEqual({ selection: ['#p'], topic: 'cue' });
    });

    it('sends a copy, so later changes do not reach the sent params', async () => {
      const { chat, sent } = recordingChat();
      const selection = ['#a'];
      chat.setContext({ selection });
      selection.push('#b');
      await say(chat, 'x');
      expect(sent[0]?.context).toStrictEqual({ selection: ['#a'] });
    });

    it('a new conversation and clear drop the context', async () => {
      const { chat } = recordingChat();
      chat.pinContext(box);
      await chat.newConversation();
      expect(chat.state).toMatchObject({ context: undefined, contextPinned: false, contextDismissed: false });
      chat.setContext(box);
      chat.removeContext();
      chat.clear();
      expect(chat.state).toMatchObject({ context: undefined, contextPinned: false, contextDismissed: false });
    });
  });
});
