// Layout tools: align, distribute and match size over the editing selection (or the slide).
// This feature's commands (validated by the main process before they run); each acts on the
// current editing selection, which main owns, except the layers.* commands, which act on a Layers row.
import { ELEMENT_ID } from '@sage/app-core/build-protocol';
import { MAX_BATCH_OPS } from '@sage/app-core/edit-protocol';
import { z } from 'zod';
import { selectedIds, type AppState } from '../state.ts';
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

/** The most chars a typed Layers name may carry before main cleans and caps it. */
const MAX_RENAME_INPUT = 1000;

export const layoutCommands = [
  cmd('layout.align', { edge: z.enum(ALIGN_EDGES), to: z.enum(ALIGN_TARGETS) }),
  cmd('layout.distribute', { axis: z.enum(DISTRIBUTE_AXES) }),
  cmd('layout.matchSize', { dimension: z.enum(MATCH_DIMENSIONS) }),
  // Sets or clears data-locked on ids (a Layers row), else on the editing selection.
  cmd('layout.lock', { locked: z.boolean(), ids: z.array(layerId).min(1).max(MAX_BATCH_OPS).optional() }),
  cmd('layers.refresh'),
  // additive adds the row to the selection (selectMany) instead of replacing it.
  cmd('layers.select', { id: layerId, additive: z.boolean().optional() }),
  cmd('layers.toggleHidden', { id: layerId }),
  // A row dropped right above or below a sibling row: restacks the painted order (stackPlan).
  cmd('layers.restack', { id: layerId, over: layerId, above: z.boolean() }),
  cmd('layout.group'),
  cmd('layout.ungroup'),
  // The typed name only: main writes it as data-name (renameOp), so no other attribute is reachable.
  cmd('layers.rename', { id: layerId, name: z.string().max(MAX_RENAME_INPUT) }),
  cmd('layers.showAll'),
  // A row's context menu (main pops it up); Rename… asks the pane to open the row's name field.
  cmd('layers.menu', { id: layerId }),
  cmd('layers.beginRename', { id: layerId }),
] as const;

/** Group can run: an editable, paused canvas with two or more objects selected. */
export function canGroup(s: AppState): boolean {
  return s.editing.canEdit && !s.playback.playing && selectedIds(s.editing).length >= 2;
}

/** Ungroup can run: an editable, paused canvas with one div selected. */
export function canUngroup(s: AppState): boolean {
  const o = s.editing.selection;
  return s.editing.canEdit && !s.playback.playing && !s.editing.multi.length && o?.tag.toLowerCase() === 'div';
}
