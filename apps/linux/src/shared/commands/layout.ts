// Layout tools: align, distribute and match size over the editing selection (or the slide).
// This feature's commands (validated by the main process before they run); each acts on the
// current editing selection, which main owns, except the layers.* commands, which act on a Layers row.
import { ELEMENT_ID } from '@sage/app-core/build-protocol';
import { z } from 'zod';
import { CANVAS_TOOL_KINDS, type CanvasToolKind } from '@sage/app-core/inspector-canvas';
import { cmd } from './common.ts';

// Wire values follow @sage/app-core's arrange vocabulary (center, size); menu labels may say Centre.
export const ALIGN_EDGES = ['left', 'center', 'right', 'top', 'middle', 'bottom'] as const;
export type AlignEdge = (typeof ALIGN_EDGES)[number];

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
  /** Arms a draw-to-place kind on the canvas (null disarms). */
  cmd('layout.tool', { kind: z.enum(CANVAS_TOOL_KINDS).nullable() }),
  cmd('layers.refresh'),
  // additive adds the row to the selection (selectMany) instead of replacing it.
  cmd('layers.select', { id: layerId, additive: z.boolean().optional() }),
  cmd('layers.toggleHidden', { id: layerId }),
] as const;

/** What choosing a draw-to-place kind sends: arm it, or disarm it when it is already armed. */
export function toolCommand(armed: CanvasToolKind | null, kind: CanvasToolKind): { type: 'layout.tool'; kind: CanvasToolKind | null } {
  return { type: 'layout.tool', kind: armed === kind ? null : kind };
}
