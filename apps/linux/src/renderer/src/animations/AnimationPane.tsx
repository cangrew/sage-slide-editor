// The Animation pane (Direct Building B6.4): the build steps of the current beat, or of the element
// selected on the canvas, with Add Animation. JS rows render through renderJsCue (E5.5).
import { useState, type ReactNode } from 'react';
import type { JsRow } from '@sage/app-core/animation-model';
import { send, useAppState } from '../store.ts';
import { Tabs } from '../shell/Tabs.tsx';
import { currentBeat } from '../thumbs/inspector-model.ts';
import { AnimationRow } from './AnimationRow.tsx';
import { PresetGallery } from './PresetGallery.tsx';
import { galleryRequests } from './gallery-model.ts';
import { animTarget, isCatalogReady, paneBars, paneRows, rowActions, rowView, type PaneMode } from './animations-view.ts';
import './animations.css';

const MODES: [PaneMode, string][] = [['beat', 'Beat'], ['element', 'Element']];
const takeGalleryRequest = galleryRequests();

export function AnimationPane({ renderJsCue }: { renderJsCue?: (row: JsRow) => ReactNode }) {
  const s = useAppState();
  const [mode, setMode] = useState<PaneMode>('beat');
  const ref = currentBeat(s.document.holds, s.playback.selectedHold, s.thumbs.spine)?.ref ?? null;
  const elementId = animTarget(s.editing.selection);
  // The pane remounts on each animations.show (and tab switch); Format > Add Animation... opens the gallery once.
  const [picking, setPicking] = useState(() => takeGalleryRequest(s.animations, !!ref && !!elementId));
  const hasUnnamed = !!s.editing.selection && !elementId;
  const chapters = s.thumbs.spine;
  const cues = s.motion.cues;
  const catalogReady = isCatalogReady(s.animations, s.editing.canEdit);
  const input = { mode, chapters, ref, elementId, catalog: s.animations.catalog, catalogReady, cues };
  const rows = paneRows(input);
  const bars = paneBars(rows, input);
  const add = ref && elementId ? () => setPicking((p) => !p) : undefined;
  return (
    <div className="animation-pane">
      <Tabs value={mode} onChange={setMode} items={MODES} />
      <button type="button" className="anim-add" data-id="animations.add" disabled={!add || !s.editing.canEdit}
        title={add ? `Animate #${elementId} on ${ref}` : addBlocker(ref, hasUnnamed)} aria-expanded={picking} onClick={add}>Add Animation</button>
      <PainterButton armed={!!s.animations.painter} disabled={!elementId || !s.editing.canEdit} />
      {picking && <PresetGallery beat={ref} elementId={elementId} onDone={() => setPicking(false)} />}
      {rows.length === 0
        ? <div className="placeholder">{emptyText(mode, ref, elementId, hasUnnamed)}</div>
        : (
          <ol className="anim-rows">
            {rows.map((r) => [rowView(r).key, r] as const).map(([key, r]) => (r.origin === 'js' && renderJsCue
              ? <li key={key}>{renderJsCue(r)}</li>
              : <AnimationRow key={key} row={r} bar={bars.get(key)} canEdit={s.editing.canEdit}
                actions={rowActions(r, { chapters, holds: s.document.holds, start: bars.get(key)?.start ?? r.start ?? 0 })} />))}
          </ol>
        )}
      {s.animations.status && <p className="anim-status" role="status">{s.animations.status}</p>}
    </div>
  );
}

/** Click arms the Painter for one paint (or cancels it); double-click keeps it armed until Escape. */
function PainterButton({ armed, disabled }: { armed: boolean; disabled: boolean }) {
  return (
    <button type="button" className="anim-painter" data-id="animations.painter" aria-pressed={armed} disabled={disabled && !armed}
      title="Copy this element's animations to the next selection (double-click to keep painting)"
      onClick={() => send(armed ? { type: 'anim.paintCancel' } : { type: 'anim.paintArm' })}
      onDoubleClick={() => send({ type: 'anim.paintArm', sticky: true })}>Animation Painter</button>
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
