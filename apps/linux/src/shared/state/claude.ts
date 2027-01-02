// The Claude pane and the Materials tab (Phase 6).
// This feature's slice of AppState (AppState['claude']): the chat (ClaudeChat's snapshot as
// plain data), talk.json's materials, and the material preview. Plain data only: these types
// mirror app-core's (claude-chat, claude-protocol, materials), which import Node modules the
// renderer cannot load.

export type ClaudePhase = 'idle' | 'starting' | 'running' | 'error';
export type ToolStatus = 'running' | 'done' | 'error' | 'denied';
export type EffortView = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type AskDecisionView = 'allow' | 'allowTalk' | 'deny';

export interface ToolRowView {
  readonly id: string;
  readonly name: string;
  readonly summary: string;
  readonly status: ToolStatus;
  readonly detail?: string;
  readonly path?: string;
  readonly beat?: string;
}

/** The hidden context a message carries (app-core's SendContext): the chip above the composer. */
export interface ContextView {
  readonly selection: readonly string[];
  readonly beat?: string;
  readonly hold?: number;
  readonly label?: string;
  readonly topic?: string;
}

export type ChatEntryView =
  | { readonly kind: 'user'; readonly id: number; readonly text: string; readonly context?: ContextView }
  | { readonly kind: 'assistant'; readonly id: number; readonly text: string }
  | { readonly kind: 'tool'; readonly row: ToolRowView }
  | { readonly kind: 'notice'; readonly id: number; readonly text: string; readonly isError: boolean };

export interface AskView {
  readonly tool: string;
  readonly title: string;
  readonly summary: string;
  readonly path?: string;
  readonly reason: string;
  readonly scope: string;
}

export interface PermissionView {
  readonly id: number;
  readonly ask: AskView;
}

export interface MaterialItemView {
  readonly absolutePath: string;
  readonly name: string;
  readonly isDirectory: boolean;
  readonly children?: readonly MaterialItemView[];
  readonly omitted: number;
}

export interface MaterialEntryView {
  readonly key: string;
  readonly path: string;
  readonly absolutePath: string;
  readonly exists: boolean;
  readonly isDirectory: boolean;
  readonly items: readonly MaterialItemView[];
  readonly omitted: number;
}

/** What the preview overlay shows (the Quick Look of the Mac app). */
export type MaterialPreview =
  | { readonly kind: 'image' | 'pdf'; readonly path: string; readonly name: string; readonly url: string }
  | { readonly kind: 'text'; readonly path: string; readonly name: string; readonly text: string; readonly truncated: boolean }
  | { readonly kind: 'none'; readonly path: string; readonly name: string; readonly message: string };

export interface ClaudeState {
  readonly entries: readonly ChatEntryView[];
  readonly phase: ClaudePhase;
  readonly statusMessage?: string;
  /** The model the running conversation is on (claude.status). */
  readonly model?: string;
  readonly sessionId?: string;
  readonly skillLoaded?: boolean;
  readonly lastCost?: number;
  readonly sessionCost: number;
  readonly contextTokens?: number;
  /** Permission cards, oldest first; the first is shown. */
  readonly permissions: readonly PermissionView[];
  readonly lastEditedBeat?: string;
  readonly followsClaude: boolean;
  /** The prompt text (kept here so switching tabs does not lose it). */
  readonly draft: string;
  readonly effort: EffortView;
  readonly chosenModel: string;
  readonly attachments: readonly string[];
  /** Tool row ids the user expanded. */
  readonly expanded: readonly string[];
  /** talk.json's materials (the Materials tab). */
  readonly materials: readonly MaterialEntryView[];
  readonly preview: MaterialPreview | null;
  /**
   * The context the next message carries, or none (no chip). Filled by the main process, which
   * must leave it undefined when app-core reports ChatState.contextDismissed (the user removed it).
   */
  readonly context?: ContextView;
  /** True when Ask Claude pinned the context, so the selection does not replace it. */
  readonly contextPinned?: boolean;
  /** Bumped by every Ask Claude: the renderer shows the pane and focuses the composer. */
  readonly focusRequest: number;
}

export const initialClaude: ClaudeState = {
  entries: [], phase: 'idle', sessionCost: 0, permissions: [], followsClaude: true, draft: '',
  effort: 'high', chosenModel: 'claude-opus-5-5', attachments: [], expanded: [], materials: [], preview: null,
  focusRequest: 0,
};
