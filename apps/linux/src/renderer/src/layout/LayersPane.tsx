// The Layers navigator tab (D6.4): the chapter's objects in stacking order, topmost first, with
// their beat ranges. Rows hidden at the current hold are dimmed; clicking one seeks and selects it.
// Names come from the talk's files, so they only ever render as text. The padlock locks a row on the canvas.
import { memo, useMemo, type MouseEvent } from 'react';
import { selectedIds } from '../../../shared/state.ts';
import { currentLayerHold, type LayerRowView } from '../../../shared/state/layers.ts';
import { send, useAppState } from '../store.ts';
import { LockIcon } from '../thumbs/icons.tsx';
import { animationCounts, isDimmed } from './layers-view.ts';
import './layers.css';

const INDENT_PX = 14;
const ROW_PAD_PX = 6;

/** onAnimations opens the Animation pane in Element mode for a row (after selecting it). */
export function LayersPane({ onAnimations }: { onAnimations: (id: string) => void }) {
  const s = useAppState();
  const { chapter, rows } = s.layers;
  const counts = useMemo(() => animationCounts(s.thumbs.spine), [s.thumbs.spine]);
  const now = currentLayerHold(s.document.holds, chapter, s.playback.selectedHold, s.playback.t);
  const selected = new Set(selectedIds(s.editing));
  if (rows.length === 0) return <div className="placeholder">{emptyText(chapter, s.editing.canEdit)}</div>;
  return (
    <ul className="layers" role="tree" aria-label="Layers">
      {rows.map((r) => (
        <LayerRow key={r.id} row={r} count={counts.get(r.id) ?? 0} selected={selected.has(r.id)}
          dimmed={isDimmed(r.visible, now)} onAnimations={onAnimations} />
      ))}
    </ul>
  );
}

interface RowProps {
  row: LayerRowView; count: number; selected: boolean; dimmed: boolean; onAnimations: (id: string) => void;
}

// Memoized: the pane re-renders on every playhead move, a row only when its own props change.
const LayerRow = memo(function LayerRow({ row, count, selected, dimmed, onAnimations }: RowProps) {
  const select = (e: MouseEvent) => send({ type: 'layers.select', id: row.id, additive: e.shiftKey || e.ctrlKey });
  const classes = ['layer-row', selected && 'selected', dimmed && 'dimmed', row.locked && 'locked'].filter(Boolean).join(' ');
  return (
    <li className={classes} role="treeitem" aria-level={row.depth + 1} aria-selected={selected} data-layer={row.id}
      style={{ paddingLeft: ROW_PAD_PX + row.depth * INDENT_PX }}>
      <button type="button" className="layer-name" onClick={select}
        title={`#${row.id} (${row.tag}), ${row.range}${row.locked ? ', locked on the canvas' : ''}`}>
        {row.made === 'claude' && <span className="claude-dot" role="img" aria-label="Made by Claude" title="Made by Claude" />}
        <span className="layer-label">{row.label}</span>
        <span className="layer-range">{row.range}</span>
      </button>
      {count > 0 && (
        <button type="button" className="layer-anims" aria-label={`${count} animations of #${row.id}`}
          title={`Show the animations of #${row.id}`} onClick={() => onAnimations(row.id)}>{count}</button>
      )}
      <button type="button" className="layer-lock" aria-pressed={row.locked}
        aria-label={`${row.locked ? 'Unlock' : 'Lock'} #${row.id}`} title={row.locked ? 'Unlock it on the canvas' : 'Lock it on the canvas'}
        onClick={() => send({ type: 'layout.lock', locked: !row.locked, ids: [row.id] })}><LockIcon open={!row.locked} /></button>
    </li>
  );
});

function emptyText(chapter: string | null, canEdit: boolean): string {
  if (!canEdit) return 'Layers list the objects of an editable talk.';
  return chapter ? 'This chapter has no objects with an id.' : 'Move the canvas to a chapter to list its objects.';
}
