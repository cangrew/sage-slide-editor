// The Layers navigator tab (D6.4): the chapter's objects in stacking order, topmost first, with
// their beat ranges. Rows hidden at the current hold are dimmed; clicking one seeks and selects it.
// The eye hides a row on the canvas for this session only (D6.8); Show All brings them back.
// Names come from the talk's files, so they only ever render as text.
import { memo, useMemo, type MouseEvent } from 'react';
import { selectedIds } from '../../../shared/state.ts';
import { currentLayerHold, type LayerRowView } from '../../../shared/state/layers.ts';
import { send, useAppState } from '../store.ts';
import { animationCounts, isDimmed } from './layers-view.ts';
import './layers.css';

const INDENT_PX = 14;
const ROW_PAD_PX = 6;

/** onAnimations opens the Animation pane in Element mode for a row (after selecting it). */
export function LayersPane({ onAnimations }: { onAnimations: (id: string) => void }) {
  const s = useAppState();
  const { chapter, rows, hidden } = s.layers;
  const counts = useMemo(() => animationCounts(s.thumbs.spine), [s.thumbs.spine]);
  const now = currentLayerHold(s.document.holds, chapter, s.playback.selectedHold, s.playback.t);
  const selected = new Set(selectedIds(s.editing));
  const off = new Set(hidden);
  if (rows.length === 0) return <div className="placeholder">{emptyText(chapter, s.editing.canEdit)}</div>;
  return (
    <>
      {off.size > 0 && (
        <button type="button" className="layers-show-all" onClick={() => send({ type: 'layers.showAll' })}>Show All</button>
      )}
      <ul className="layers" role="tree" aria-label="Layers">
        {rows.map((r) => (
          <LayerRow key={r.id} row={r} count={counts.get(r.id) ?? 0} selected={selected.has(r.id)}
            dimmed={isDimmed(r.visible, now)} hidden={off.has(r.id)} onAnimations={onAnimations} />
        ))}
      </ul>
    </>
  );
}

interface RowProps {
  row: LayerRowView; count: number; selected: boolean; dimmed: boolean; hidden: boolean; onAnimations: (id: string) => void;
}

// Memoized: the pane re-renders on every playhead move, a row only when its own props change.
const LayerRow = memo(function LayerRow({ row, count, selected, dimmed, hidden, onAnimations }: RowProps) {
  const select = (e: MouseEvent) => send({ type: 'layers.select', id: row.id, additive: e.shiftKey || e.ctrlKey });
  const classes = ['layer-row', selected && 'selected', dimmed && 'dimmed', row.locked && 'locked', hidden && 'hidden'].filter(Boolean).join(' ');
  return (
    <li className={classes} role="treeitem" aria-level={row.depth + 1} aria-selected={selected} data-layer={row.id}
      style={{ paddingLeft: ROW_PAD_PX + row.depth * INDENT_PX }}>
      <button type="button" className="layer-name" onClick={select}
        title={`#${row.id} (${row.tag}), ${row.range}${row.locked ? ', locked on the canvas' : ''}`}>
        {row.made === 'claude' && <span className="claude-dot" role="img" aria-label="Made by Claude" title="Made by Claude" />}
        <span className="layer-label">{row.label}</span>
        <span className="layer-range">{row.range}</span>
      </button>
      <button type="button" className="layer-eye" aria-pressed={hidden}
        aria-label={`${hidden ? 'Show' : 'Hide'} #${row.id} on the canvas`} title={hidden ? 'Show on the canvas' : 'Hide on the canvas (not saved)'}
        onClick={() => send({ type: 'layers.toggleHidden', id: row.id })}>{hidden ? '\u25CB' : '\u25C9'}</button>
      {count > 0 && (
        <button type="button" className="layer-anims" aria-label={`${count} animations of #${row.id}`}
          title={`Show the animations of #${row.id}`} onClick={() => onAnimations(row.id)}>{count}</button>
      )}
    </li>
  );
});

function emptyText(chapter: string | null, canEdit: boolean): string {
  if (!canEdit) return 'Layers list the objects of an editable talk.';
  return chapter ? 'This chapter has no objects with an id.' : 'Move the canvas to a chapter to list its objects.';
}
