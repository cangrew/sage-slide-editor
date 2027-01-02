// Pure mappings between app-core's chat model and this feature's AppState slice, and the answers
// to the sidecar's app.state (TalkWindowModel+Claude.swift claudeState, follow).
import type { ChatState, LastTurn } from '@sage/app-core/claude-chat';
import type { StateResult } from '@sage/app-core/claude-protocol';
import { HoldTimeline } from '@sage/app-core/transport';
import type { AppState, Hold } from '../../shared/state.ts';
import type { ClaudeState, LastTurnView } from '../../shared/state/claude.ts';

/** The chat part of the slice (materials and the preview are kept by the controller). */
export function chatView(c: ChatState): Omit<ClaudeState, 'materials' | 'preview'> {
  return {
    entries: c.entries,
    phase: c.phase,
    statusMessage: c.statusMessage,
    model: c.model,
    sessionId: c.sessionId,
    skillLoaded: c.skillLoaded,
    lastCost: c.lastCost,
    sessionCost: c.sessionCost,
    contextTokens: c.contextTokens,
    permissions: c.permissions,
    lastEditedBeat: c.lastEditedBeat,
    followsClaude: c.followsClaude,
    draft: c.draft,
    effort: c.effort,
    chosenModel: c.chosenModel,
    attachments: c.attachments,
    expanded: [...c.expanded],
    lastTurn: c.lastTurn ? lastTurnView(c.lastTurn) : null,
  };
}

/** The turn under review as plain data; the inverse stays in the main process. */
export function lastTurnView(t: LastTurn): LastTurnView {
  const { turn, files, beats, elements, excluded } = t.turn;
  return { turn, status: t.status, files, beats, elements, excluded: excluded ?? [], reverted: t.reverted, conflicts: t.conflicts };
}

/** What talk_state reports: where the canvas is and what is selected. */
export function canvasStateResult(s: AppState, followsClaude: boolean): StateResult {
  const t = s.playback.t;
  const h = new HoldTimeline(s.document.holds, s.document.duration).current(t);
  return {
    t,
    playing: s.playback.playing,
    ...(h ? { hold: h.index, label: h.label } : {}),
    ...(h?.beat !== undefined ? { beat: h.beat } : {}),
    selection: s.editing.selection ? [s.editing.selection.id] : [],
    pinned: !followsClaude,
  };
}

/** The hold of the beat Claude edited, if the talk has one. */
export function holdOfBeat(holds: readonly Hold[], beat: string): Hold | undefined {
  return holds.find((h) => h.beat === beat);
}
