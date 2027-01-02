// The Layers navigator tab (D6.4): the chapter's objects in stacking order, topmost first, with
// their beat ranges. Rows hidden at the current hold are dimmed; clicking one seeks and selects it.
// Dragging a row onto the upper or lower half of a sibling row restacks it above or below that one.
// Names come from the talk's files, so they only ever render as text.
import { memo, useMemo, useRef, type DragEvent, type MouseEvent, type MutableRefObject } from 'react';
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
  const { chapter, rows } = s.layers;
  const counts = useMemo(() => animationCounts(s.thumbs.spine), [s.thumbs.spine]);
  const now = currentLayerHold(s.document.holds, chapter, s.playback.selectedHold, s.playback.t);
  const selected = new Set(selectedIds(s.editing));
  const dragged = useRef<LayerRowView | null>(null);
  if (rows.length === 0) return <div className="placeholder">{emptyText(chapter, s.editing.canEdit)}</div>;
  return (
    <ul className="layers" role="tree" aria-label="Layers">
      {rows.map((r) => (
        <LayerRow key={r.id} row={r} count={counts.get(r.id) ?? 0} selected={selected.has(r.id)}
          dimmed={isDimmed(r.visible, now)} onAnimations={onAnimations} dragged={dragged} />
      ))}
    </ul>
  );
}

interface RowProps {
  row: LayerRowView; count: number; selected: boolean; dimmed: boolean; onAnimations: (id: string) => void;
  /** The row being dragged (shared by the rows; a ref, so a drag re-renders nothing). */
  dragged: MutableRefObject<LayerRowView | null>;
}

/** A row can be dropped on another row of the same parent (restacking is among siblings). */
const canDrop = (from: LayerRowView | null, to: LayerRowView): from is LayerRowView =>
  from !== null && from.id !== to.id && from.parent === to.parent;

// Memoized: the pane re-renders on every playhead move, a row only when its own props change.
const LayerRow = memo(function LayerRow({ row, count, selected, dimmed, onAnimations, dragged }: RowProps) {
  const select = (e: MouseEvent) => send({ type: 'layers.select', id: row.id, additive: e.shiftKey || e.ctrlKey });
  const start = (e: DragEvent) => { dragged.current = row; e.dataTransfer.effectAllowed = 'move'; };
  const over = (e: DragEvent) => { if (canDrop(dragged.current, row)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } };
  const drop = (e: DragEvent) => {
    const from = dragged.current;
    dragged.current = null;
    if (!canDrop(from, row)) return;
    e.preventDefault();
    const box = e.currentTarget.getBoundingClientRect();
    send({ type: 'layers.restack', id: from.id, over: row.id, above: e.clientY < box.top + box.height / 2 });
  };
  const classes = ['layer-row', selected && 'selected', dimmed && 'dimmed', row.locked && 'locked'].filter(Boolean).join(' ');
  return (
    <li className={classes} role="treeitem" aria-level={row.depth + 1} aria-selected={selected} data-layer={row.id}
      draggable onDragStart={start} onDragOver={over} onDrop={drop} onDragEnd={() => { dragged.current = null; }}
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
    </li>
  );
});

function emptyText(chapter: string | null, canEdit: boolean): string {
  if (!canEdit) return 'Layers list the objects of an editable talk.';
  return chapter ? 'This chapter has no objects with an id.' : 'Move the canvas to a chapter to list its objects.';
}
