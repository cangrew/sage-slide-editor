// The inspector's Object tab for a selected set: 'N objects', a chip for every member (click one
// to select it alone) and the set's union X/Y, which move every movable member as one undo step.
// Fill & Border styles every painted member as one undo step, showing the primary's paint.
import { useState } from 'react';
import { describeCanvasObject } from '@sage/app-core/inspector-canvas';
import { styleAllRefusal } from '@sage/app-core/arrange';
import type { EditOp } from '@sage/app-core/edit-protocol';
import type { SelectionItem } from '../../../shared/state.ts';
import { send, useAppState } from '../store.ts';
import { applyEdit, Hint, NumberField, Row, Section } from '../thumbs/inspector-controls.tsx';
import { FillBorderSection } from '../thumbs/FillBorderSection.tsx';
import { fillBorderFromPaint, type FillBorder } from '../thumbs/inspector-model.ts';
import { multiTitle, paintedMembers, setFillBorderOp, setMovers, shownFillToken, unionMoveOp, unionOrigin } from './multi-model.ts';

/** Applies the edit `make` builds; the reason when it is refused (too many members for one edit, or one not placed). */
function applyOrReason(make: () => EditOp | undefined): string | null {
  try {
    const op = make();
    if (op) applyEdit(op);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** Fill & Border for the painted members, showing the primary's paint (else the first member's). */
function SetFillBorder({ items, primary }: { items: readonly SelectionItem[]; primary?: string }) {
  const [refused, setRefused] = useState<string | null>(null);
  const element = useAppState().editing.element;
  const members = paintedMembers(items);
  const shown = members.find((i) => i.id === primary) ?? members[0];
  if (!shown?.paint) return null;
  const ids = members.map((i) => i.id);
  const unstylable = styleAllRefusal(ids);
  if (unstylable) return <Section title="Fill & Border"><Hint>Cannot style the set: {unstylable}.</Hint></Section>;
  const commit = (change: Partial<FillBorder>) => setRefused(applyOrReason(() => setFillBorderOp(items, change)));
  return (
    <>
      {/* Opacity stays off: whether each member starts hidden (data-a) is known only for the primary. */}
      <FillBorderSection ids={ids} values={fillBorderFromPaint(shown.paint)} computedBorderStyle={shown.paint.borderStyle}
        activeToken={shownFillToken(element, shown.id, primary)} opacityAllowed={null} onCommit={commit} />
      {refused && <Hint>Cannot style the set: {refused}.</Hint>}
    </>
  );
}

export function MultiInspector({ items, primary }: { items: readonly SelectionItem[]; primary?: string }) {
  const origin = unionOrigin(items), placed = setMovers(items) !== null;
  const [refused, setRefused] = useState<string | null>(null);
  const move = (to: { x?: number; y?: number }) => setRefused(applyOrReason(() => unionMoveOp(items, to)));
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
        {!placed && <Hint>The canvas did not report where every member sits on the stage, so the set cannot be moved here.</Hint>}
        {placed && !origin && <Hint>None of these can move on its own (inline text or parts of an SVG drawing), so they move with their containers.</Hint>}
        {refused && <Hint>Cannot move the set: {refused}.</Hint>}
      </Section>
      <SetFillBorder items={items} primary={primary} />
    </div>
  );
}
