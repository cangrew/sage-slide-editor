// The inspector's Object tab for a selected set: 'N objects', a chip for every member (click one
// to select it alone) and the set's union X/Y, which move every movable member as one undo step.
import { useState } from 'react';
import { describeCanvasObject } from '@sage/app-core/inspector-canvas';
import type { SelectionItem } from '../../../shared/state.ts';
import { send } from '../store.ts';
import { applyEdit, Hint, NumberField, Row, Section } from '../thumbs/inspector-controls.tsx';
import { ArrangeButtons } from './ArrangeButtons.tsx';
import { multiTitle, setMovers, unionMoveOp, unionOrigin } from './multi-model.ts';

/** Applies the union move; the reason when it is refused (too many members for one edit, or one not placed). */
function moveTo(items: readonly SelectionItem[], to: { x?: number; y?: number }): string | null {
  try {
    const op = unionMoveOp(items, to);
    if (op) applyEdit(op);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

export function MultiInspector({ items, primary }: { items: readonly SelectionItem[]; primary?: string }) {
  const origin = unionOrigin(items), placed = setMovers(items) !== null;
  const [refused, setRefused] = useState<string | null>(null);
  const move = (to: { x?: number; y?: number }) => setRefused(moveTo(items, to));
  return (
    <div className="insp-stack">
      <div className="insp-object">
        <span className="insp-object-id" data-id="inspector.multi">{multiTitle(items.length)}</span>
      </div>
      <ul className="insp-chips" aria-label="Selected objects">
        {items.map((i) => (
          <li key={i.id}>
            <button type="button" className={i.id === primary ? 'on' : ''} title={`Select only ${describeCanvasObject(i.id)}`}
              onClick={() => send({ type: 'canvas.selectObject', id: i.id })}>{describeCanvasObject(i.id)}</button>
          </li>
        ))}
      </ul>
      <Section title="Arrange">
        <Row label="Position" disabled={!origin}>
          <NumberField label="X" value={origin?.x ?? 0} id="x" onCommit={(v) => move({ x: v })} />
          <NumberField label="Y" value={origin?.y ?? 0} id="y" onCommit={(v) => move({ y: v })} />
        </Row>
        <ArrangeButtons movable={items.filter((i) => i.movable).length} multi />
        {!placed && <Hint>The canvas did not report where every member sits on the stage, so the set cannot be moved here.</Hint>}
        {placed && !origin && <Hint>None of these can move on its own (inline text or parts of an SVG drawing), so they move with their containers.</Hint>}
        {refused && <Hint>Cannot move the set: {refused}.</Hint>}
      </Section>
    </div>
  );
}
