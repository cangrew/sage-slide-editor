// The Layers navigator tab (D6.4): the chapter's objects in stacking order, topmost first, with
// their beat ranges. Rows hidden at the current hold are dimmed; clicking one seeks and selects it.
// Dragging a row onto the upper or lower half of a sibling row restacks it above or below that one.
// Names come from the talk's files, so they only ever render as text. Double-click or F2 renames
// a row (data-name); the arrow keys, Home and End move the selection through the tree. The padlock
// locks a row on the canvas. The eye hides a row on the canvas for this session only (D6.8); Show
// All brings them back. Right-clicking a row opens its context menu (main's layer-menu.ts).
import { memo, useEffect, useMemo, useRef, useState, type DragEvent, type FocusEvent, type KeyboardEvent, type MouseEvent, type MutableRefObject } from 'react';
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
  const { chapter, rows, hidden, renameRequest } = s.layers;
  const counts = useMemo(() => animationCounts(s.thumbs.spine), [s.thumbs.spine]);
  const now = currentLayerHold(s.document.holds, chapter, s.playback.selectedHold, s.playback.t);
  const selected = new Set(selectedIds(s.editing));
  const dragged = useRef<LayerRowView | null>(null);
  const off = new Set(hidden);
  if (rows.length === 0) return <div className="placeholder">{emptyText(chapter, s.editing.canEdit)}</div>;
  return (
    <>
      {off.size > 0 && (
        <button type="button" className="layers-show-all" onClick={() => send({ type: 'layers.showAll' })}>Show All</button>
      )}
      <ul className="layers" role="tree" aria-label="Layers" onKeyDown={navigate}>
        {rows.map((r) => (
          <LayerRow key={r.id} row={r} count={counts.get(r.id) ?? 0} selected={selected.has(r.id)}
            dimmed={isDimmed(r.visible, now)} hidden={off.has(r.id)} onAnimations={onAnimations} dragged={dragged}
            renameAsk={renameRequest?.id === r.id ? renameRequest.n : 0} />
        ))}
      </ul>
    </>
  );
}

const NAV_KEYS = new Set(['ArrowUp', 'ArrowDown', 'Home', 'End']);

/** Moves focus and the selection to the row above or below (or the first or last) the focused one. */
function navigate(e: KeyboardEvent<HTMLUListElement>) {
  const from = (e.target as HTMLElement).closest<HTMLElement>('.layer-name');
  if (!from || !NAV_KEYS.has(e.key)) return;
  e.preventDefault();
  const names = [...e.currentTarget.querySelectorAll<HTMLElement>('.layer-name')];
  const at = names.indexOf(from);
  const to = e.key === 'Home' ? 0 : e.key === 'End' ? names.length - 1 : at + (e.key === 'ArrowUp' ? -1 : 1);
  const target = names[Math.max(0, Math.min(names.length - 1, to))];
  const id = target?.closest<HTMLElement>('[data-layer]')?.dataset.layer;
  if (!target || !id || target === from) return;
  target.focus();
  send({ type: 'layers.select', id });
}

interface RowProps {
  row: LayerRowView; count: number; selected: boolean; dimmed: boolean; hidden: boolean; onAnimations: (id: string) => void;
  /** The row being dragged (shared by the rows; a ref, so a drag re-renders nothing). */
  dragged: MutableRefObject<LayerRowView | null>;
  /** Changes (above 0) each time the row's context menu asks for Rename…. */
  renameAsk: number;
}

/** A row can be dropped on another row of the same parent (restacking is among siblings). */
const canDrop = (from: LayerRowView | null, to: LayerRowView): from is LayerRowView =>
  from !== null && from.id !== to.id && from.parent === to.parent;

// Memoized: the pane re-renders on every playhead move, a row only when its own props change.
const LayerRow = memo(function LayerRow({ row, count, selected, dimmed, hidden, onAnimations, dragged, renameAsk }: RowProps) {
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
  const [renaming, setRenaming] = useState(false);
  const asked = useRef(renameAsk); // a request from before the row mounted (another tab) is stale
  useEffect(() => { if (renameAsk !== asked.current && renameAsk > 0) setRenaming(true); asked.current = renameAsk; }, [renameAsk]);
  const refocus = useRef(false); // Enter or Escape closed the field: focus comes back to the row
  const done = (keyboard: boolean) => { refocus.current = keyboard; setRenaming(false); };
  const focusBack = (b: HTMLButtonElement | null) => { if (b && refocus.current) { refocus.current = false; b.focus(); } };
  const select = (e: MouseEvent) => send({ type: 'layers.select', id: row.id, additive: e.shiftKey || e.ctrlKey });
  const onKey = (e: KeyboardEvent) => { if (e.key === 'F2') { e.preventDefault(); setRenaming(true); } };
  const classes = ['layer-row', selected && 'selected', dimmed && 'dimmed', row.locked && 'locked', hidden && 'hidden'].filter(Boolean).join(' ');
  return (
    <li className={classes} role="treeitem" aria-level={row.depth + 1} aria-selected={selected} data-layer={row.id}
      draggable onDragStart={start} onDragOver={over} onDrop={drop} onDragEnd={() => { dragged.current = null; }}
      onContextMenu={(e) => { e.preventDefault(); send({ type: 'layers.menu', id: row.id }); }}
      style={{ paddingLeft: ROW_PAD_PX + row.depth * INDENT_PX }}>
      {renaming ? <RenameField row={row} done={done} /> : (
      <button type="button" className="layer-name" ref={focusBack} onClick={select} onDoubleClick={() => setRenaming(true)} onKeyDown={onKey}
        title={`#${row.id} (${row.tag}), ${row.range}${row.locked ? ', locked on the canvas' : ''}. Double-click to rename`}>
        {row.made === 'claude' && <span className="claude-dot" role="img" aria-label="Made by Claude" title="Made by Claude" />}
        <span className="layer-label">{row.label}</span>
        <span className="layer-range">{row.range}</span>
      </button>)}
      <button type="button" className="layer-eye" aria-pressed={hidden}
        aria-label={`${hidden ? 'Show' : 'Hide'} #${row.id} on the canvas`} title={hidden ? 'Show on the canvas' : 'Hide on the canvas (not saved)'}
        onClick={() => send({ type: 'layers.toggleHidden', id: row.id })}>{hidden ? '\u25CB' : '\u25C9'}</button>
      {count > 0 && (
        <button type="button" className="layer-anims" aria-label={`${count} animations of #${row.id}`}
          title={`Show the animations of #${row.id}`} onClick={() => onAnimations(row.id)}>{count}</button>
      )}
      <button type="button" className="layer-lock" aria-pressed={row.locked}
        aria-label={`Locked #${row.id}`} title={row.locked ? 'Unlock it on the canvas' : 'Lock it on the canvas'}
        onClick={() => send({ type: 'layout.lock', locked: !row.locked, ids: [row.id] })}><LockIcon open={!row.locked} /></button>
    </li>
  );
});

/** The inline rename field: Enter or leaving it renames (when the text changed), Escape cancels. */
function RenameField({ row, done }: { row: LayerRowView; done: (keyboard: boolean) => void }) {
  const closed = useRef(false); // Enter or Escape closed it: the blur as it unmounts does nothing
  const close = (keyboard: boolean) => { closed.current = true; done(keyboard); };
  const commit = (e: FocusEvent<HTMLInputElement> | KeyboardEvent<HTMLInputElement>) => {
    if (closed.current) return;
    const name = e.currentTarget.value;
    close(e.type === 'keydown');
    if (name !== row.label) send({ type: 'layers.rename', id: row.id, name });
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === 'Enter') commit(e);
    else if (e.key === 'Escape') close(true);
  };
  return (
    <input className="layer-rename" aria-label={`Name of #${row.id}`} defaultValue={row.label}
      autoFocus onFocus={(e) => e.currentTarget.select()} onKeyDown={onKey} onBlur={commit} />
  );
}

function emptyText(chapter: string | null, canEdit: boolean): string {
  if (!canEdit) return 'Layers list the objects of an editable talk.';
  return chapter ? 'This chapter has no objects with an id.' : 'Move the canvas to a chapter to list its objects.';
}
