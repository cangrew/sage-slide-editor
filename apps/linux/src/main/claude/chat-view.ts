// Pure mappings between app-core's chat model and this feature's AppState slice, and the answers
// to the sidecar's app.state (TalkWindowModel+Claude.swift claudeState, follow).
import type { ChatState, LastTurn } from '@sage/app-core/claude-chat';
import { SELECTED_TEXT_MAX, type SelectedObject, type SendContext, type StateResult } from '@sage/app-core/claude-protocol';
import type { CanvasObject, SpineSnapshot } from '@sage/app-core/inspector';
import { HoldTimeline } from '@sage/app-core/transport';
import { selectedIds, type AppState, type Hold } from '../../shared/state.ts';
import type { ClaudeState, LastTurnView } from '../../shared/state/claude.ts';
import type { AskAbout } from '../../shared/commands/claude.ts';

/** The chat part of the slice (materials, the preview and focusRequest are kept by the controller). */
export function chatView(c: ChatState): Omit<ClaudeState, 'materials' | 'preview' | 'focusRequest'> {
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
    // A removed chip shows nothing, though app-core keeps the context to notice when it changes.
    ...(c.context && !c.contextDismissed ? { context: c.context } : {}),
    contextPinned: c.contextPinned,
    lastTurn: c.lastTurn ? lastTurnView(c.lastTurn) : null,
  };
}

/** The turn under review as plain data; the inverse stays in the main process. */
export function lastTurnView(t: LastTurn): LastTurnView {
  const { turn, files, beats, elements, excluded } = t.turn;
  return { turn, status: t.status, files, beats, elements, excluded: excluded ?? [], reverted: t.reverted, conflicts: t.conflicts };
}

/** The context the selection implies (the chip): the selected id and the inspector's hold, else
 *  the hold at t. None without a selection, so a message never carries a context nobody chose. */
export function contextFor(s: AppState): SendContext | undefined {
  const sel = s.editing.selection;
  if (!sel) return undefined;
  const { holds, duration } = s.document;
  const picked = s.playback.selectedHold;
  const h = (picked !== null ? holds.find((x) => x.index === picked) : undefined)
    ?? new HoldTimeline(holds, duration).current(s.playback.t);
  return {
    selection: [sel.id],
    ...(h?.beat !== undefined ? { beat: h.beat } : {}),
    ...(h ? { hold: h.index, label: h.label } : {}),
  };
}

/** What talk_state reports: where the canvas is, what is selected (every member of a set, in its order) and the hold the inspector shows. */
export function canvasStateResult(s: AppState, followsClaude: boolean, spine?: SpineSnapshot): StateResult {
  const t = s.playback.t;
  const h = new HoldTimeline(s.document.holds, s.document.duration).current(t);
  const sel = s.editing.multi.length ? s.editing.multi : s.editing.selection ? [s.editing.selection] : [];
  return {
    t,
    playing: s.playback.playing,
    ...(h ? { hold: h.index, label: h.label } : {}),
    ...(h?.beat !== undefined ? { beat: h.beat } : {}),
    selection: selectedIds(s.editing),
    ...(sel.length ? { selected: sel.map((o) => selectedObject(o, sceneOf(spine, o.root ?? '', h?.beat), spine)) } : {}),
    ...(s.playback.selectedHold !== null ? { selectedHold: s.playback.selectedHold } : {}),
    pinned: !followsClaude,
  };
}

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };

/** An object's html as plain text: style, script and template dropped with their contents, tags dropped
 *  (line breaks, blocks and cells become spaces), a few entities decoded, whitespace collapsed, capped
 *  without leaving half a surrogate pair. */
export function plainText(html: string): string {
  const cut = html.replace(/<(style|script|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(?:br|\/?(?:p|div|li|ul|ol|h[1-6]|section|tr|td|th))\b[^>]*>/gi, ' ').replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e: string) => ENTITIES[e] ?? '')
    .replace(/\s+/g, ' ').trim().slice(0, SELECTED_TEXT_MAX);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/** The scene file stem ("scenes/x.html" is "x") holding the .scene `root`: the chapter named `root`,
 *  else the chapter that owns `beat` (the hold at t). '' outside any .scene or when neither is known. */
function sceneOf(spine: SpineSnapshot | undefined, root: string, beat: string | undefined): string {
  if (root === '') return '';
  const file = (spine?.chapter(root) ?? (beat === undefined ? undefined : spine?.locate(beat)?.chapter))?.scene;
  return file?.replace(/^.*\//, '').replace(/\.html?$/, '') ?? '';
}

/** Every beat build step whose sel is `#id`, as beat ref and index into that beat's builds. */
function buildRefs(spine: SpineSnapshot | undefined, id: string): NonNullable<SelectedObject['builds']> {
  return (spine?.chapters ?? []).flatMap((c) => c.beats.flatMap((b) => (b.builds ?? []).flatMap((step, index) =>
    targets(step, id) ? [{ beat: `${c.id}.${b.id}`, index }] : [])));
}

const targets = (step: unknown, id: string): boolean =>
  !!step && typeof step === 'object' && typeof (step as { sel?: unknown }).sel === 'string'
  && (step as { sel: string }).sel.trim() === `#${id}`;

function selectedObject(o: CanvasObject, scene: string, spine: SpineSnapshot | undefined): SelectedObject {
  const text = o.html != null ? plainText(o.html) : '';
  const builds = buildRefs(spine, o.id);
  return {
    id: o.id,
    tag: o.tag.toLowerCase(),
    scene,
    root: o.root ?? '',
    box: { x: o.left, y: o.top, w: Math.max(0, o.width), h: Math.max(0, o.height) },
    ...(text ? { text } : {}),
    ...(o.made !== undefined ? { made: o.made } : {}),
    ...(builds.length > 0 ? { builds } : {}),
  };
}

/** The hold of the beat Claude edited, if the talk has one. */
export function holdOfBeat(holds: readonly Hold[], beat: string): Hold | undefined {
  return holds.find((h) => h.beat === beat);
}

/** What Ask Claude is about once the selection and chip filled the gaps: a topic, id and beat. */
export type AskSubject = AskAbout & { readonly topic: NonNullable<AskAbout['topic']> };

/** The draft Ask Claude prefills for `a`, for the person to finish (a passed draft wins). */
export function askDraft(a: AskSubject): string {
  if (a.draft !== undefined) return a.draft;
  const el = a.id ? `#${a.id}` : 'this';
  const where = a.beat ? ` in ${a.beat}` : '';
  switch (a.topic) {
    case 'element': return `Change ${el}${where} so that `;
    case 'beat': return a.beat ? `Change the beat ${a.beat} so that ` : 'Change this beat so that ';
    case 'turn': return `You changed ${el}${where}. About that change: `;
    case 'motion': return `Change the motion of ${el}${where} so that `;
    case 'preset': {
      const kind = a.category ? `a preset in the ${a.category} category` : 'an animation preset';
      return `Create ${kind}${a.id ? ` for #${a.id}` : ''} that `;
    }
    case 'cue': {
      if (!a.cue) return `Change the locked motion of ${el}${where} so that `;
      const { method, sel, reason, file, line } = a.cue;
      const at = file ? ` (${file}${line !== undefined ? `:${line}` : ''})` : '';
      return `The ${method} cue on ${sel}${where}${at} is locked${reason ? `: ${reason}` : ''}. Change it so that `;
    }
  }
}
