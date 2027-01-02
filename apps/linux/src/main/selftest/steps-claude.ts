// The Claude pane and the Materials tab (Phase 6): SelfTestClaude.swift. The Claude step
// replays the recorded session tests/claude/caption-frame.ndjson into the chat (no sidecar
// calls, no API calls), checks the canvas followed the edited beat and that app.state /
// app.goto answer, opens a permission card and writes claude-pane.png, window-claude.png and
// claude.txt. The Materials step lists temp materials and writes materials.png,
// window-materials.png and materials-preview.png. Both draw only the app's own window. The
// turn step, on a temp copy, scripts a Claude write and its claude.turn: Ctrl+Z leaves it,
// Revert restores the pre-turn bytes as one undo entry, and Ctrl+Z then re-applies Claude's.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SidecarLocator } from '@sage/app-core/sidecar-locator';
import { decode, type JSONValue } from '@sage/app-core/json';
import { edit } from '@sage/app-core/edit-protocol';
import { AppRequest, ClaudeNotification, schemas, type AskParams } from '@sage/app-core/claude-protocol';
import { blocks, runs } from '@sage/app-core/chat-markdown';
import { usd } from '@sage/app-core/claude-format';
import type { App } from '../app.ts';
import { claudeOf } from '../claude/install.ts';
import type { ClaudeController } from '../claude/claude-controller.ts';
import type { FeatureSteps, SelfTestContext } from './runner.ts';
import { sleep, waitFor } from './runner.ts';
import { booted, goToHold, tempCopy } from './steps-canvas.ts';
import { capturePane, clickTab, pageEval, transcriptText } from '../claude/selftest-helpers.ts';
import { materialsStep } from '../claude/selftest-materials.ts';
import { captureRetrying } from '../platform/capture.ts';

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const TRACE = 'tests/claude/caption-frame.ndjson';
const START_HOLD = 4;

function traceText(app: App): string | undefined {
  const named = app.opts.env['SAGE_SELFTEST_CLAUDE_TRACE'];
  const repo = SidecarLocator.repoRoot(app.locator);
  const path = named ?? (repo ? join(repo, TRACE) : undefined);
  return path && existsSync(path) ? readFileSync(path, 'utf8') : undefined;
}

/** Plays the recording into the chat: returns how many messages and notifications it held. */
async function replay(claude: ClaudeController, text: string): Promise<{ sent: number; notes: number }> {
  let sent = 0, notes = 0;
  for (const line of text.split('\n')) {
    let o: unknown;
    try { o = JSON.parse(line); } catch { continue; }
    if (typeof o !== 'object' || o === null) continue;
    const rec = o as Record<string, unknown>;
    if (rec['kind'] === 'send' && typeof rec['text'] === 'string') {
      await claude.send(rec['text']);
      sent += 1;
    } else if (rec['kind'] === 'notify' && typeof rec['method'] === 'string') {
      claude.chat.apply(rec['method'], rec['params'] as JSONValue | undefined);
      notes += 1;
      if (rec['method'] === ClaudeNotification.delta) await sleep(5);
    }
  }
  return { sent, notes };
}

async function claudeStep(app: App, ctx: SelfTestContext): Promise<void> {
  const claude = claudeOf(app);
  const text = traceText(app);
  if (!ctx.check(!!claude && text !== undefined, 'claude: the recorded session was found') || !claude || text === undefined) return;
  if (app.store.state.document.talk?.kind !== 'beatFormat') return;
  const chat = claude.chat;
  // Sends go nowhere while the recording plays: the self-test never reaches Claude.
  chat.commands = { send: async () => {}, interrupt: async () => {}, reset: async () => {} };
  try {
    chat.clear();
    chat.setFollowsClaude(true);
    await replayAndCheck(app, ctx, claude, text);
    await requestsAndCard(app, ctx, claude);
  } finally {
    chat.commands = claude.liveCommands;
  }
}

async function replayAndCheck(app: App, ctx: SelfTestContext, claude: ClaudeController, text: string): Promise<void> {
  const chat = claude.chat;
  // Start away from the title so following the edit is visible.
  await goToHold(app, Math.min(START_HOLD, app.store.state.document.holds.length));
  await waitFor(5, () => app.store.state.playback.t > 6);
  const start = app.store.state.playback.t;
  const { sent, notes } = await replay(claude, text);
  ctx.check(sent === 2 && notes > 40, `claude: replayed ${sent} messages and ${notes} notifications`);
  const title = app.store.state.document.holds.find((h) => h.beat === 'line.title');
  const followed = await waitFor(5, () => near(app.store.state.playback.t, title?.at ?? -1));
  ctx.check(followed, `claude: the canvas followed the edited beat line.title (t ${start} -> ${app.store.state.playback.t})`);
  const rows = chat.state.entries.flatMap((e) => (e.kind === 'tool' ? [e.row] : []));
  ctx.check(rows.map((r) => r.name).join(',') === 'Read,Edit,talk_frame,Read' && rows.every((r) => r.status === 'done'),
    `claude: four finished tool rows (${rows.map((r) => `${r.name}:${r.status}`).join(' ')})`);
  ctx.check(chat.state.phase === 'idle' && chat.state.sessionCost > 0 && chat.state.skillLoaded === true,
    `claude: idle, cost ${usd(chat.state.sessionCost)}, skill loaded`);
}

async function requestsAndCard(app: App, ctx: SelfTestContext, claude: ClaudeController): Promise<void> {
  const chat = claude.chat;
  const t = () => app.store.state.playback.t;
  try {
    const s = decode(schemas.stateResult, await claude.requestHandler(AppRequest.state, undefined), 'app.state');
    ctx.check(s.beat === 'line.title' && !s.pinned && near(s.t, t()), `claude: app.state reports t ${s.t}, beat ${s.beat ?? '-'}`);
  } catch (e) {
    ctx.check(false, `claude: app.state answered (${String(e)})`);
  }
  const holds = app.store.state.document.holds;
  const target = holds.length >= 2 ? holds[1]!.at : 0;
  chat.setFollowsClaude(false);
  const pinned = await claude.requestHandler(AppRequest.goto, { t: target });
  ctx.check(JSON.stringify(pinned) === JSON.stringify({ t: t() }) && t() !== target, 'claude: a pinned canvas stays put on app.goto');
  chat.setFollowsClaude(true);
  await claude.requestHandler(AppRequest.goto, { t: target });
  ctx.check(await waitFor(5, () => near(t(), target)), `claude: app.goto moved the canvas to ${target}`);
  const unknown = await claude.requestHandler('app.nope', undefined).then(() => 'answered', (e: unknown) => String((e as { rpcError?: { code: number } }).rpcError?.code));
  ctx.check(unknown === '-32601', `claude: an unknown app request is method not found (${unknown})`);

  // Inline code in a reply: only the spans are monospaced (the pane PNG shows it).
  const reply = '\n\nRun `talkc validate --render` before you shoot, then **look** at each frame of `line.title`.';
  chat.apply(ClaudeNotification.delta, { text: reply });
  const last = chat.state.entries.at(-1);
  const para = blocks(last?.kind === 'assistant' ? last.text : '').at(-1);
  const r = runs(para?.kind === 'paragraph' ? para.text : '');
  ctx.check(r.filter((x) => x.code).map((x) => x.text).join('|') === 'talkc validate --render|line.title' && r.some((x) => !x.code && x.text.startsWith('Run')),
    `claude: inline code is its own runs in a plain paragraph (${r.length} runs)`);
  // The effort control and an attachment chip, as a drop from the Materials tab leaves it.
  chat.setEffort('xhigh');
  const root = app.store.state.document.talk?.root;
  if (root) chat.attach(join(root, 'talk.json'));
  ctx.check(chat.state.attachments.join(',') === 'talk.json', `claude: a dropped file is attached as ${chat.state.attachments.join(', ')}`);

  // A permission card, as app.ask would show it.
  const edit = chat.state.entries.find((e) => e.kind === 'tool' && e.row.name === 'Edit');
  if (edit?.kind === 'tool') chat.toggleExpanded(edit.row.id);
  const ask: AskParams = {
    tool: 'Bash', title: 'Claude wants to use Bash: Build the talk', summary: 'npx talkc build .',
    reason: 'Shell commands can change files anywhere.', scope: 'Bash commands starting with "npx talkc"',
  };
  const answer = claude.requestHandler(AppRequest.ask, ask as unknown as JSONValue);
  await waitFor(2, () => chat.pendingPermission !== undefined);
  const shown = await waitFor(5, () => pageEval(app, `!!document.querySelector('.right-pane .permission-card') && document.querySelector('.right-pane .tabs .on')?.textContent === 'Claude'`));
  ctx.check(shown, 'claude: the permission card shows in the Claude tab');
  await sleep(400);
  await capturePane(app, ctx, '.right-pane', 'claude-pane.png');
  const win = await captureRetrying(async () => app.window?.webContents.capturePage());
  if (win && !win.isEmpty()) ctx.write('window-claude.png', win.toPNG());
  chat.answer(undefined, 'deny');
  const decided = await answer;
  ctx.check(JSON.stringify(decided) === '{"decision":"deny"}' && chat.state.permissions.length === 0, 'claude: the permission card answered deny');
  chat.detach('talk.json');
  chat.setEffort('high');
  ctx.write('claude.txt', transcriptText(chat.state));
  await clickTab(app, '.right-pane', 'Inspector');
}

const SCRIPTED_TURN = 901;

async function turnStep(app: App, ctx: SelfTestContext, source: string): Promise<void> {
  const claude = claudeOf(app);
  if (!claude || !source || app.store.state.document.talk?.kind !== 'beatFormat') return;
  const { copy, remove } = tempCopy(source, 'turn');
  const prior = app.store.state.document.talk?.root;
  try {
    await app.openPath(copy);
    const root = () => app.store.state.document.talk?.root;
    const opened = await waitFor(60, () => booted(app) && root() !== prior && root()?.endsWith('/talk') === true && !!app.editing.edits.service && !!app.editing.currentSpine);
    if (!ctx.check(opened, 'turn: temp copy opened')) return;
    await revertRoundTrip(app, ctx, claude, copy);
  } finally {
    remove();
  }
}

async function revertRoundTrip(app: App, ctx: SelfTestContext, claude: ClaudeController, copy: string): Promise<void> {
  const client = app.sidecar.current?.client;
  const beat = app.store.state.document.holds.find((h) => h.beat !== undefined)?.beat;
  const hold = beat ? app.editing.currentSpine?.locate(beat)?.beat.hold : undefined;
  if (!ctx.check(!!client && !!beat, 'turn: a sidecar and a beat to edit') || !client || !beat) return;
  const spine = join(copy, 'talk.json');
  const bytes = () => readFileSync(spine, 'utf8');
  const before = bytes();
  // A fresh talk's history, then Claude's write straight to the sidecar (never the undo stack).
  app.editing.edits.reset();
  const written = await edit(client, { op: 'setHold', args: { ref: beat, hold: (hold ?? 1) + 0.5 } });
  const claudes = bytes();
  claude.notification(ClaudeNotification.turn, { turn: SCRIPTED_TURN, files: written.changed, beats: [beat], elements: [], inverse: written.inverse });
  ctx.check(claudes !== before && app.store.state.claude.lastTurn?.status === 'review', `turn: Claude's write is under review (${written.changed.join(', ')})`);
  await app.dispatch({ type: 'edit.undo' });
  ctx.check(bytes() === claudes, 'turn: Ctrl+Z after the turn left Claude\'s write in place');
  await app.dispatch({ type: 'claude.turnRevert', turn: SCRIPTED_TURN });
  const titles = app.editing.edits.undoStack.map((u) => u.title);
  ctx.check(bytes() === before && app.store.state.claude.lastTurn?.status === 'reverted' && titles.join('|') === 'Revert Claude\'s changes',
    `turn: Revert restored the pre-turn bytes as one undo entry (${JSON.stringify(titles)})`);
  await app.dispatch({ type: 'edit.undo' });
  ctx.check(bytes() === claudes, 'turn: Ctrl+Z after the revert re-applied Claude\'s bytes');
  await waitFor(30, () => !app.editing.edits.state.busy);
}

export const claudeSteps: FeatureSteps = {
  afterBoot: [
    ['claude', (app, ctx) => claudeStep(app, ctx)],
    ['materials', (app, ctx, source) => materialsStep(app, ctx, source)],
  ],
  afterEdit: [['claude turn', (app, ctx, source) => turnStep(app, ctx, source)]],
};
