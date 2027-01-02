// The Animation pane (Direct Building B6.4): the build steps of the current beat, or of the element
// selected on the canvas, with Add Animation. JS rows render through renderJsCue (E5.5). Clicking a
// build row opens its Effect Options (B6.7) below the list.
import { useState, type ReactNode } from 'react';
import type { BuildRow, JsRow } from '@sage/app-core/animation-model';
import { send, useAppState } from '../store.ts';
import { Tabs } from '../shell/Tabs.tsx';
import { currentBeat } from '../thumbs/inspector-model.ts';
import { AnimationRow } from './AnimationRow.tsx';
import { EffectOptions } from './EffectOptions.tsx';
import { animTarget, isCatalogReady, paneBars, paneRows, rowActions, rowView, type PaneMode } from './animations-view.ts';
import './animations.css';

const MODES: [PaneMode, string][] = [['beat', 'Beat'], ['element', 'Element']];

export function AnimationPane({ renderJsCue }: { renderJsCue?: (row: JsRow) => ReactNode }) {
  const s = useAppState();
  const [mode, setMode] = useState<PaneMode>('beat');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const ref = currentBeat(s.document.holds, s.playback.selectedHold, s.thumbs.spine)?.ref ?? null;
  const elementId = animTarget(s.editing.selection);
  const hasUnnamed = !!s.editing.selection && !elementId;
  const chapters = s.thumbs.spine;
  const cues = s.motion.cues;
  const catalogReady = isCatalogReady(s.animations, s.editing.canEdit);
  const input = { mode, chapters, ref, elementId, catalog: s.animations.catalog, catalogReady, cues };
  const rows = paneRows(input);
  const bars = paneBars(rows, input);
  const selected = rows.find((r): r is BuildRow => r.origin === 'build' && rowView(r).key === selectedKey) ?? null;
  const select = (r: BuildRow) => { setSelectedKey(rowView(r).key); send({ type: 'animations.options', id: r.preset ?? null }); };
  const preset = selected?.preset !== undefined && s.animations.options?.id === selected.preset ? s.animations.options : null;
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
            {rows.map((r) => [rowView(r).key, r] as const).map(([key, r]) => (r.origin === 'js' && renderJsCue
              ? <li key={key}>{renderJsCue(r)}</li>
              : <AnimationRow key={key} row={r} bar={bars.get(key)} canEdit={s.editing.canEdit}
                selected={key === selectedKey} onSelect={r.origin === 'build' ? () => select(r) : undefined}
                actions={rowActions(r, { chapters, holds: s.document.holds, start: bars.get(key)?.start ?? r.start ?? 0 })} />))}
          </ol>
        )}
      {selected && <EffectOptions key={`${selected.beat}:${selected.index}:${preset?.id ?? ''}`} row={selected} preset={preset} canEdit={s.editing.canEdit} />}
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
