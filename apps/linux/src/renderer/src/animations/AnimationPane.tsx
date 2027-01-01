// The Animation pane (Direct Building B6.4): the build steps of the current beat, or of the element
// selected on the canvas, with Add Animation. JS rows render through renderJsCue (E5.5).
import { useState, type ReactNode } from 'react';
import type { JsRow } from '@sage/app-core/animation-model';
import { send, useAppState } from '../store.ts';
import { Tabs } from '../shell/Tabs.tsx';
import { currentBeat } from '../thumbs/inspector-model.ts';
import { AnimationRow } from './AnimationRow.tsx';
import { animTarget, paneRows, rowView, type PaneMode } from './animations-view.ts';

const MODES: [PaneMode, string][] = [['beat', 'Beat'], ['element', 'Element']];

export function AnimationPane({ renderJsCue }: { renderJsCue?: (row: JsRow) => ReactNode }) {
  const s = useAppState();
  const [mode, setMode] = useState<PaneMode>('beat');
  const ref = currentBeat(s.document.holds, s.playback.selectedHold, s.thumbs.spine)?.ref ?? null;
  const elementId = animTarget(s.editing.selection);
  const hasUnnamed = !!s.editing.selection && !elementId;
  const rows = paneRows({ mode, chapters: s.thumbs.spine, ref, elementId, catalog: s.animations.catalog });
  // Until the gallery (B6.6) lands, Add Animation adds an Appear step for the element on this beat.
  const add = ref && elementId ? () => send({ type: 'anim.add', ref, sel: `#${elementId}`, effect: 'in' }) : undefined;
  return (
    <div className="animation-pane">
      <Tabs value={mode} onChange={setMode} items={MODES} />
      <button type="button" className="anim-add" data-id="animations.add" disabled={!add || !s.editing.canEdit}
        title={add ? `Animate #${elementId} on ${ref}` : 'Select an element on a beat first'} onClick={add}>Add Animation</button>
      {rows.length === 0
        ? <div className="placeholder">{emptyText(mode, ref, elementId, hasUnnamed)}</div>
        : (
          <ol className="anim-rows">
            {rows.map((r) => (r.origin === 'js' && renderJsCue
              ? <li key={rowView(r).key}>{renderJsCue(r)}</li>
              : <AnimationRow key={rowView(r).key} row={r} />))}
          </ol>
        )}
      {s.animations.status && <p className="anim-status" role="status">{s.animations.status}</p>}
    </div>
  );
}

function emptyText(mode: PaneMode, ref: string | null, elementId: string | null, hasUnnamed: boolean): string {
  if (mode === 'beat') return ref ? `${ref} has no animations.` : 'Move the canvas to a beat to see its animations.';
  if (hasUnnamed) return 'Give the element an id to animate it.';
  return elementId ? `#${elementId} has no animations.` : 'Select an element on the canvas to see its animations.';
}
