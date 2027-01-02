// The Animation pane (Direct Building B6.4): the build steps of the current beat, or of the element
// selected on the canvas, with Add Animation. Literal JS rows render through renderJsCue (CueRow by
// default, E5.5); locked JS rows and build steps share the list as AnimationRow.
import { useState, type ReactNode } from 'react';
import type { JsRow } from '@sage/app-core/animation-model';
import { send, useAppState } from '../store.ts';
import { Tabs } from '../shell/Tabs.tsx';
import { currentBeat } from '../thumbs/inspector-model.ts';
import { AnimationRow, isInlineCue, renderCueRow } from './AnimationRow.tsx';
import { animTarget, isCatalogReady, moveBlocker, paneBars, paneRows, rowActions, rowView, type PaneMode } from './animations-view.ts';
import './animations.css';

const MODES: [PaneMode, string][] = [['beat', 'Beat'], ['element', 'Element']];

interface Props {
  /** Renders a literal JS row; moveBlocker says why it cannot move into the builds (null: it can). */
  renderJsCue?: (row: JsRow, moveBlocker: string | null) => ReactNode;
  /** The tab shown first (Beat unless given). */
  initialMode?: PaneMode;
}

export function AnimationPane({ renderJsCue = renderCueRow, initialMode = 'beat' }: Props) {
  const s = useAppState();
  const [mode, setMode] = useState<PaneMode>(initialMode);
  const ref = currentBeat(s.document.holds, s.playback.selectedHold, s.thumbs.spine)?.ref ?? null;
  const elementId = animTarget(s.editing.selection);
  const hasUnnamed = !!s.editing.selection && !elementId;
  const chapters = s.thumbs.spine;
  const cues = s.motion.cues;
  const catalogReady = isCatalogReady(s.animations, s.editing.canEdit);
  const input = { mode, chapters, ref, elementId, catalog: s.animations.catalog, catalogReady, cues };
  const rows = paneRows(input);
  const bars = paneBars(rows, input);
  // Until the gallery (B6.6) lands, Add Animation adds an Appear step for the element on this beat.
  const add = ref && elementId ? () => send({ type: 'anim.add', ref, sel: `#${elementId}`, effect: 'in' }) : undefined;
  return (
    <div className="animation-pane">
      <Tabs value={mode} onChange={setMode} items={MODES} />
      <button type="button" className="anim-add" data-id="animations.add" disabled={!add || !s.editing.canEdit}
        title={add ? `Animate #${elementId} on ${ref}` : addBlocker(ref, hasUnnamed)} onClick={add}>Add Animation</button>
      {rows.length === 0
        ? <div className="placeholder">{emptyText(mode, ref, elementId, hasUnnamed)}</div>
        : (
          <ol className="anim-rows">
            {rows.map((r) => [rowView(r).key, r] as const).map(([key, r]) => (isInlineCue(r)
              ? <li key={key} className="anim-cue" data-id={`animations.${key}`}>{renderJsCue(r, moveBlocker(r.cue, s.motion, chapters))}</li>
              : <AnimationRow key={key} row={r} bar={bars.get(key)} canEdit={s.editing.canEdit}
                actions={rowActions(r, { chapters, holds: s.document.holds, start: bars.get(key)?.start ?? r.start ?? 0 })} />))}
          </ol>
        )}
      {s.animations.status && <p className="anim-status" role="status">{s.animations.status}</p>}
    </div>
  );
}

function addBlocker(ref: string | null, hasUnnamed: boolean): string {
  if (hasUnnamed) return 'Give the element a plain id to animate it';
  return ref ? 'Select an element to animate' : 'Move the canvas to a beat first';
}

function emptyText(mode: PaneMode, ref: string | null, elementId: string | null, hasUnnamed: boolean): string {
  if (mode === 'beat') return ref ? `${ref} has no animations.` : 'Move the canvas to a beat to see its animations.';
  if (hasUnnamed) return 'Give the element an id to animate it.';
  return elementId ? `#${elementId} has no animations.` : 'Select an element on the canvas to see its animations.';
}
