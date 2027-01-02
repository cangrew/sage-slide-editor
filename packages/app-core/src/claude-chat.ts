// The chat pane's model (PLAN 6.3; port of ClaudeChat.swift): the transcript built from claude.*
// notifications, the pending permission requests behind app.ask, cost and context, and the
// canvas-follow switch. The state is a readonly snapshot replaced on every change; the pane
// subscribes to it. Inline Markdown lives in chat-markdown.ts and the footer text helpers in
// claude-format.ts.

import { resolve } from 'node:path';
import {
  CONTEXT_ID_RE, ClaudeNotification, MAX_CONTEXT_SELECTION, STANDARD_MODEL, isModel, schemas,
  type AskDecision, type AskParams, type ClaudeState, type Effort, type Model, type SendContext, type SendParams, type ToolParams,
  type TurnParams,
} from './claude-protocol.ts';
import type { JSONValue } from './json.ts';
import { tryDecode } from './json.ts';
import { attachmentPath } from './materials.ts';
import type { KeyValueStore } from './platform.ts';

export type ToolRow = Readonly<ToolParams>;

export type ChatEntry =
  /** `context` is the hidden context the message carried (the chip shown on the entry). */
  | { readonly kind: 'user'; readonly id: number; readonly text: string; readonly context?: SendContext }
  | { readonly kind: 'assistant'; readonly id: number; readonly text: string }
  | { readonly kind: 'tool'; readonly row: ToolRow }
  /** A status line in the transcript: a stop, an error, the budget. */
  | { readonly kind: 'notice'; readonly id: number; readonly text: string; readonly isError: boolean };

/** A stable key for a transcript entry. */
export function entryId(e: ChatEntry): string {
  switch (e.kind) {
    case 'user': return `u${e.id}`;
    case 'assistant': return `a${e.id}`;
    case 'tool': return `t${e.row.id}`;
    case 'notice': return `n${e.id}`;
  }
}

/** Where the last turn's review stands: waiting for the person, accepted, or every file reverted. */
export type TurnStatus = 'review' | 'accepted' | 'reverted';

/** Claude's last turn that wrote talk files, and what the person did with it. */
export interface LastTurn {
  readonly turn: TurnParams;
  readonly status: TurnStatus;
  /** Files restored so far, in the order they were reverted. */
  readonly reverted: readonly string[];
  /** Files whose revert was refused because they changed after the turn. */
  readonly conflicts: readonly string[];
}

export interface PermissionRequest {
  readonly id: number;
  readonly ask: AskParams;
}

/** Sends commands to the sidecar (the window model wires it to the SidecarClient). */
export interface ChatCommands {
  send(params: SendParams): Promise<void>;
  interrupt(): Promise<void>;
  reset(): Promise<void>;
}

export interface ChatState {
  readonly entries: readonly ChatEntry[];
  /** The sidecar's conversation state (Swift: `state`). */
  readonly phase: ClaudeState;
  readonly statusMessage: string | undefined;
  readonly model: string | undefined;
  readonly sessionId: string | undefined;
  readonly skillLoaded: boolean | undefined;
  /** USD of the last request, and of this conversation since the app opened it. */
  readonly lastCost: number | undefined;
  readonly sessionCost: number;
  readonly contextTokens: number | undefined;
  /** Permission cards, oldest first; the first is shown. */
  readonly permissions: readonly PermissionRequest[];
  /** The beat Claude last edited (navigator highlight, canvas follow). */
  readonly lastEditedBeat: string | undefined;
  /** When false the user pinned the canvas: Claude's edits and talk_goto do not move it. */
  readonly followsClaude: boolean;
  readonly draft: string;
  /** Reasoning effort sent with every message (the footer control). */
  readonly effort: Effort;
  /** The model sent with every message (the pane's model menu). */
  readonly chosenModel: Model;
  /** Files attached to the next message (paths as the prompt will name them). */
  readonly attachments: readonly string[];
  /** The talk folder: attachments inside it or next to it are named relative to it. */
  readonly attachmentBase: string | undefined;
  /** Rows the user expanded. */
  readonly expanded: ReadonlySet<string>;
  /** The context the next message carries (the chip above the composer): the selection, or a pinned one. */
  readonly context: SendContext | undefined;
  /** True when Ask Claude pinned the context: selection changes do not replace it until it is sent or removed. */
  readonly contextPinned: boolean;
  /** True when the user removed the chip: nothing is sent until the context changes. */
  readonly contextDismissed: boolean;
  /** The last turn that wrote talk files; a later turn replaces it (an unreviewed one counts as accepted). */
  readonly lastTurn: LastTurn | undefined;
}

/** Tools whose finished row names a beat Claude changed: file edits and the app's spine tools. */
export const EDITING_TOOLS: ReadonlySet<string> = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'talk_insert_beat', 'talk_set_notes', 'talk_edit', 'talk_compose', 'talk_preset_save']);

/** The KeyValueStore key remembering the chosen model across launches. */
export const MODEL_KEY = 'claude.model';

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A copy of `c`, so a caller's later changes to its selection array do not reach the state. */
const copyContext = (c: SendContext): SendContext => ({ ...c, selection: [...c.selection] });

/** A copy of `c` the sidecar accepts: ids it would refuse are dropped and the rest capped. */
const acceptedContext = (c: SendContext): SendContext =>
  ({ ...c, selection: c.selection.filter((id) => CONTEXT_ID_RE.test(id)).slice(0, MAX_CONTEXT_SELECTION) });

function sameContext(a: SendContext | undefined, b: SendContext | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.beat === b.beat && a.hold === b.hold && a.label === b.label && a.topic === b.topic
    && a.selection.length === b.selection.length && a.selection.every((s, i) => s === b.selection[i]);
}

const NO_CONTEXT = { context: undefined, contextPinned: false, contextDismissed: false } as const;

export class ClaudeChat {
  /** Sends commands to the sidecar; without it nothing can be sent. */
  commands: ChatCommands | undefined;
  /** Called when Claude finished an edit to a beat (and the canvas should follow it). */
  onEditedBeat: ((beat: string) => void) | undefined;

  private current: ChatState;
  private readonly listeners = new Set<(s: ChatState) => void>();
  private nextId = 0;
  private readonly waiting = new Map<number, (d: AskDecision) => void>();
  /** The context the selection last implied, kept while a pin hides it so sending the pin restores it. */
  private followed: SendContext | undefined;

  /** `store` remembers the chosen model (the app passes its settings; tests pass none or their own). */
  constructor(private readonly store?: KeyValueStore) {
    const saved = store?.get(MODEL_KEY);
    this.current = {
      entries: [], phase: 'idle', statusMessage: undefined, model: undefined, sessionId: undefined, skillLoaded: undefined,
      lastCost: undefined, sessionCost: 0, contextTokens: undefined, permissions: [], lastEditedBeat: undefined,
      followsClaude: true, draft: '', effort: 'high', chosenModel: isModel(saved) ? saved : STANDARD_MODEL,
      attachments: [], attachmentBase: undefined, expanded: new Set(), lastTurn: undefined, ...NO_CONTEXT,
    };
  }

  get state(): ChatState { return this.current; }

  subscribe(listener: (s: ChatState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private update(patch: Partial<ChatState>): void {
    this.current = { ...this.current, ...patch };
    for (const l of [...this.listeners]) l(this.current);
  }

  private take(): number { this.nextId += 1; return this.nextId; }

  get isBusy(): boolean { return this.current.phase === 'running' || this.current.phase === 'starting'; }
  get pendingPermission(): PermissionRequest | undefined { return this.current.permissions[0]; }
  /** The last turn while it waits for the person's review. */
  get reviewTurn(): LastTurn | undefined {
    const t = this.current.lastTurn;
    return t?.status === 'review' ? t : undefined;
  }
  get canSend(): boolean { return this.current.draft.trim() !== '' && this.commands !== undefined; }

  // Settings the pane edits.

  setDraft(draft: string): void { this.update({ draft }); }
  setEffort(effort: Effort): void { this.update({ effort }); }
  setFollowsClaude(followsClaude: boolean): void { this.update({ followsClaude }); }
  setAttachmentBase(attachmentBase: string | undefined): void { this.update({ attachmentBase }); }

  setChosenModel(chosenModel: Model): void {
    this.store?.set(MODEL_KEY, chosenModel);
    this.update({ chosenModel });
  }

  // Context (the chip)

  /**
   * The context the selection implies (undefined for none). A pinned context ignores it. A
   * dismissed chip stays dismissed while the context is the same, and comes back when it changes.
   */
  setContext(context: SendContext | undefined): void {
    const next = context && acceptedContext(context);
    this.followed = next;
    const c = this.current;
    if (c.contextPinned || sameContext(c.context, next)) return;
    this.update({ context: next, contextDismissed: false });
  }

  /** The user removed the chip: the next message carries no context, and a pin is released. */
  removeContext(): void {
    this.update({ contextPinned: false, contextDismissed: this.current.context !== undefined });
  }

  /** Ask Claude: shows `context` and keeps it until it is sent or removed, whatever the selection does. */
  pinContext(context: SendContext): void {
    this.update({ context: acceptedContext(context), contextPinned: true, contextDismissed: false });
  }

  /** Expands the row `id`, or collapses it when it is expanded. */
  toggleExpanded(id: string): void {
    const expanded = new Set(this.current.expanded);
    if (!expanded.delete(id)) expanded.add(id);
    this.update({ expanded });
  }

  // Notifications

  /** Applies one claude.* notification. Unknown methods and undecodable params are ignored. */
  apply(method: string, params: JSONValue | undefined): void {
    switch (method) {
      case ClaudeNotification.status: return this.applyStatus(params);
      case ClaudeNotification.delta: {
        const p = tryDecode(schemas.deltaParams, params);
        if (p) this.appendText(p.text);
        return;
      }
      case ClaudeNotification.tool: {
        const p = tryDecode(schemas.toolParams, params);
        if (p) this.upsert(p);
        return;
      }
      case ClaudeNotification.result: return this.applyResult(params);
      case ClaudeNotification.turn: {
        const turn = tryDecode(schemas.turnParams, params);
        if (turn) this.update({ lastTurn: { turn, status: 'review', reverted: [], conflicts: [] } });
        return;
      }
      default:
    }
  }

  private applyStatus(params: JSONValue | undefined): void {
    const p = tryDecode(schemas.statusParams, params);
    if (!p) return;
    const c = this.current;
    this.update({
      phase: p.state,
      sessionId: p.sessionId ?? c.sessionId,
      model: p.model ?? c.model,
      skillLoaded: p.skillLoaded ?? c.skillLoaded,
      statusMessage: p.message !== undefined || p.state === 'idle' ? p.message : c.statusMessage,
    });
    if (p.state === 'error' && p.message !== undefined) this.notice(p.message, true);
  }

  private applyResult(params: JSONValue | undefined): void {
    const p = tryDecode(schemas.resultParams, params);
    if (!p) return;
    this.update({
      lastCost: p.cost,
      sessionCost: p.totalCost,
      contextTokens: p.usage.contextTokens > 0 ? p.usage.contextTokens : this.current.contextTokens,
      sessionId: p.sessionId,
    });
    if (p.error) this.notice(p.error.message, p.error.kind !== 'interrupted');
    this.denyAll(); // A request that ended leaves no question open.
  }

  private appendText(text: string): void {
    const last = this.current.entries.at(-1);
    if (last?.kind === 'assistant') {
      this.update({ entries: [...this.current.entries.slice(0, -1), { ...last, text: last.text + text }] });
    } else {
      this.update({ entries: [...this.current.entries, { kind: 'assistant', id: this.take(), text: text.replace(/^\n+/, '') }] });
    }
  }

  private upsert(row: ToolRow): void {
    const entries = this.current.entries;
    const at = entries.findLastIndex((e) => e.kind === 'tool' && e.row.id === row.id);
    const entry: ChatEntry = { kind: 'tool', row };
    this.update({ entries: at < 0 ? [...entries, entry] : entries.map((e, i) => (i === at ? entry : e)) });
    if (row.status === 'done' && row.beat !== undefined && EDITING_TOOLS.has(row.name)) {
      this.update({ lastEditedBeat: row.beat });
      if (this.current.followsClaude) this.onEditedBeat?.(row.beat);
    }
  }

  private notice(text: string, isError: boolean): void {
    this.update({ entries: [...this.current.entries, { kind: 'notice', id: this.take(), text, isError }] });
  }

  // The last turn's review

  /** The turn under review if it is `turn`; a reply for a replaced turn finds nothing. */
  private reviewOf(turn: number): LastTurn | undefined {
    const t = this.reviewTurn;
    return t?.turn.turn === turn ? t : undefined;
  }

  /** The person keeps `turn`. */
  accept(turn: number): void {
    const t = this.reviewOf(turn);
    if (t) this.update({ lastTurn: { ...t, status: 'accepted' } });
  }

  /** `files` of `turn` were restored; the turn is reverted once every file of it is. */
  markReverted(turn: number, files: readonly string[]): void {
    const t = this.reviewOf(turn);
    if (!t) return;
    const fresh = files.filter((f) => t.turn.files.includes(f) && !t.reverted.includes(f));
    if (fresh.length === 0) return;
    const reverted = [...t.reverted, ...fresh];
    const done = t.turn.files.every((f) => reverted.includes(f));
    this.update({
      lastTurn: { ...t, reverted, conflicts: t.conflicts.filter((f) => !fresh.includes(f)), status: done ? 'reverted' : 'review' },
    });
  }

  /** The sidecar refused to revert `files` of `turn`: they changed after the turn. */
  markConflict(turn: number, files: readonly string[]): void {
    const t = this.reviewOf(turn);
    if (!t) return;
    const fresh = files.filter((f) => t.turn.files.includes(f) && !t.reverted.includes(f) && !t.conflicts.includes(f));
    if (fresh.length > 0) this.update({ lastTurn: { ...t, conflicts: [...t.conflicts, ...fresh] } });
  }

  /** Forgets the turn under review (its talk closed, or a new conversation began). */
  dropTurn(): void {
    if (this.current.lastTurn) this.update({ lastTurn: undefined });
  }

  // Permissions (app.ask)

  /** Shows a permission card and waits for the user's answer. */
  ask(params: AskParams): Promise<AskDecision> {
    const id = this.take();
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.update({ permissions: [...this.current.permissions, { id, ask: params }] });
    });
  }

  /** The user's answer to the card `id` (the first pending one when undefined). */
  answer(id: number | undefined, decision: AskDecision): void {
    const target = id ?? this.current.permissions[0]?.id;
    if (target === undefined) return;
    this.update({ permissions: this.current.permissions.filter((p) => p.id !== target) });
    const resolve = this.waiting.get(target);
    this.waiting.delete(target);
    resolve?.(decision);
  }

  private denyAll(): void {
    for (const p of this.current.permissions) this.answer(p.id, 'deny');
  }

  // Commands

  /**
   * Adds a file to the next message (dropped from the Materials sidebar or the file manager). The
   * path is relative to the attachment base (the talk) when that reads better; duplicates are ignored.
   */
  attach(file: string): void {
    const base = this.current.attachmentBase;
    const p = base === undefined ? resolve(file) : attachmentPath(file, base);
    if (!this.current.attachments.includes(p)) this.update({ attachments: [...this.current.attachments, p] });
  }

  detach(path: string): void {
    this.update({ attachments: this.current.attachments.filter((a) => a !== path) });
  }

  /** Sends the draft with the attached files. The user's message goes into the transcript at once. */
  async send(): Promise<void> {
    const text = this.current.draft.trim();
    const commands = this.commands;
    if (text === '' || !commands) return;
    const { attachments, effort, chosenModel, contextDismissed, contextPinned } = this.current;
    const context = contextDismissed ? undefined : this.current.context;
    const carried = context === undefined ? {} : { context: copyContext(context) };
    const shown = attachments.length === 0 ? text : `${text}\n\nAttached: ${attachments.join(', ')}`;
    // Sending a pin releases it: the chip goes back to what the selection implies now.
    const unpinned = contextPinned ? { context: this.followed, contextPinned: false, contextDismissed: false } : {};
    this.update({
      ...unpinned, draft: '', attachments: [], phase: 'running',
      entries: [...this.current.entries, { kind: 'user', id: this.take(), text: shown, ...carried }],
    });
    const params: SendParams = {
      text, ...(attachments.length === 0 ? {} : { attachments: [...attachments] }), effort, model: chosenModel, ...carried,
    };
    try {
      await commands.send(params);
    } catch (e) {
      this.update({ phase: 'error' });
      this.notice(`Could not send: ${errorText(e)}`, true);
    }
  }

  async stop(): Promise<void> {
    try {
      await this.commands?.interrupt();
    } catch {
      // Nothing to interrupt, or the sidecar is gone: the status notifications say what happened.
    }
  }

  async newConversation(): Promise<void> {
    const commands = this.commands;
    if (!commands) return;
    this.denyAll();
    try {
      await commands.reset();
    } catch {
      // The sidecar is gone: the transcript is cleared anyway, and the next send starts fresh.
    }
    this.update({ entries: [], lastCost: undefined, contextTokens: undefined, lastEditedBeat: undefined, lastTurn: undefined, ...NO_CONTEXT });
  }

  /** Empties the transcript and the status (self-test, previews). */
  clear(): void {
    this.denyAll();
    this.update({
      entries: [], phase: 'idle', statusMessage: undefined, lastCost: undefined, sessionCost: 0, contextTokens: undefined,
      lastEditedBeat: undefined, expanded: new Set(), attachments: [], lastTurn: undefined, ...NO_CONTEXT,
    });
  }
}
