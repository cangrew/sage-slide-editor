// Layout tools: align, distribute, match size, group and ungroup over the editing selection (or the slide).
// This feature's commands (validated by the main process before they run); each acts on the
// current editing selection, which main owns, except the layers.* commands, which act on a Layers row.
import { ELEMENT_ID } from '@sage/app-core/build-protocol';
import { z } from 'zod';
import type { ArrangeCommand } from '@sage/app-core/arrange';
import { CANVAS_TOOL_KINDS, isCanvasMemberIds, type CanvasToolKind } from '@sage/app-core/inspector-canvas';
import type { Command } from '../commands.ts';
import { selectedIds, type AppState } from '../state.ts';
import { cmd } from './common.ts';

// Wire values follow @sage/app-core's arrange vocabulary (center, size); menu labels may say Centre.
export const ALIGN_EDGES = ['left', 'center', 'right', 'top', 'middle', 'bottom'] as const;
export type AlignEdge = (typeof ALIGN_EDGES)[number];

/** Each edge's name in the menu and the inspector. */
export const ALIGN_EDGE_LABELS: Record<AlignEdge, string> = {
  left: 'Left', center: 'Centre', right: 'Right', top: 'Top', middle: 'Middle', bottom: 'Bottom',
};

/** What an align lines up against: the selection's union box or the whole slide. */
export const ALIGN_TARGETS = ['selection', 'slide'] as const;
export type AlignTarget = (typeof ALIGN_TARGETS)[number];

export const DISTRIBUTE_AXES = ['horizontal', 'vertical'] as const;
export type DistributeAxis = (typeof DISTRIBUTE_AXES)[number];

export const MATCH_DIMENSIONS = ['width', 'height', 'size'] as const;
export type MatchDimension = (typeof MATCH_DIMENSIONS)[number];

/** An element id as the talk writes it (the build protocol's pattern); Layers acts on one row. */
const layerId = z.string().regex(ELEMENT_ID);

export const layoutCommands = [
  cmd('layout.align', { edge: z.enum(ALIGN_EDGES), to: z.enum(ALIGN_TARGETS) }),
  cmd('layout.distribute', { axis: z.enum(DISTRIBUTE_AXES) }),
  cmd('layout.matchSize', { dimension: z.enum(MATCH_DIMENSIONS) }),
  cmd('layout.group'),
  cmd('layout.ungroup'),
  cmd('layers.refresh'),
  // additive adds the row to the selection (selectMany) instead of replacing it.
  cmd('layers.select', { id: layerId, additive: z.boolean().optional() }),
  cmd('layers.toggleHidden', { id: layerId }),
  /** Arms a draw-to-place kind on the canvas (null disarms). */
  cmd('layout.tool', { kind: z.enum(CANVAS_TOOL_KINDS).nullable() }),
] as const;

/** An arrange the menu and the inspector offer (a move is the inspector's X/Y fields). */
export type LayoutCommand = Exclude<ArrangeCommand, { kind: 'move' }>;

/** The fewest selected objects each command acts on. */
export function minObjects(c: LayoutCommand): number {
  if (c.kind === 'distribute') return 3;
  return c.kind === 'align' && c.to === 'slide' ? 1 : 2;
}

/** The layout.* command that runs `c`. */
export const layoutCommand = (c: LayoutCommand): Command =>
  c.kind === 'align' ? { type: 'layout.align', edge: c.edge, to: c.to }
    : c.kind === 'distribute' ? { type: 'layout.distribute', axis: c.axis } : { type: 'layout.matchSize', dimension: c.dimension };

/** How many objects an arrange may act on now (0 while the canvas takes no edits or a member is an address). */
export function arrangeCount(s: AppState): number {
  const ids = selectedIds(s.editing);
  return s.editing.canEdit && !s.playback.playing && isCanvasMemberIds(ids) ? ids.length : 0;
}

/** The inspector's count: its `movable` members, or 0 whenever the menu's arrange items are off. */
export const inspectorArrangeCount = (s: AppState, movable: number): number => Math.min(movable, arrangeCount(s));

/** Group can run: an editable, paused canvas with two or more objects selected, none an address. */
export function canGroup(s: AppState): boolean {
  return arrangeCount(s) >= 2;
}

/** Ungroup can run: an editable, paused canvas with one div selected by its id, not an address. */
export function canUngroup(s: AppState): boolean {
  const o = s.editing.selection;
  return arrangeCount(s) === 1 && !s.editing.multi.length && o?.tag.toLowerCase() === 'div';
}

/** What choosing a draw-to-place kind sends: arm it, or disarm it when it is already armed. */
export function toolCommand(armed: CanvasToolKind | null, kind: CanvasToolKind): { type: 'layout.tool'; kind: CanvasToolKind | null } {
  return { type: 'layout.tool', kind: armed === kind ? null : kind };
}
