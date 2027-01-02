// The inspector's Object tab for a selected SVG part (C2b): its paint (Fill, Stroke, width,
// dash and cap), each change one setSvgAttrs edit and one undo; a connector also gets its
// Connector section.
import { useReducer } from 'react';
import type { CanvasObject, CanvasSvgInfo } from '@sage/app-core/inspector-canvas';
import { describeCanvasObject } from '@sage/app-core/inspector-canvas';
import { AttachLine, ConnectorInspector } from './ConnectorInspector.tsx';
import { canAttach, connectorView } from './connector-model.ts';
import { applyEdit, Hint, NumberField, Row, Section, TextCommitField } from './inspector-controls.tsx';
import { THEME_TOKENS } from './inspector-model.ts';
import { dashChange, LINE_CAPS, shapePaint, shapePaintOp, wellPick, type ShapePaint } from './shape-model.ts';

const HEX = /^#[0-9a-f]{6}$/i;
const CUSTOM = 'custom';

export function ShapeInspector({ o, svg }: { o: CanvasObject; svg: CanvasSvgInfo }) {
  const p = shapePaint(svg), c = connectorView(svg);
  const set = (change: Partial<ShapePaint>) => applyEdit(shapePaintOp(o.id, change));
  // Bumped when a typed width or dash is refused, so the field remounts showing the part's value.
  const [rev, reset] = useReducer((n: number) => n + 1, 0);
  return (
    <div className="insp-stack">
      <div className="insp-object">
        <span className="insp-object-id" title={o.id}>{describeCanvasObject(o.id)}</span>
        <span className="insp-tag">{svg.kind}</span>
      </div>
      <Section title="Paint">
        <PaintRow label="Fill" id="fill" value={p.fill} onChange={(fill) => set({ fill })} />
        <PaintRow label="Stroke" id="stroke" value={p.stroke} onChange={(stroke) => set({ stroke })} />
        <Row label="Width">
          {typeof p.width === 'number'
            ? <NumberField key={rev} label="px" value={p.width} id="strokeWidth" onCommit={(width) => { if (width >= 0) set({ width }); else reset(); }} />
            : <span className="insp-unit">{p.width}</span>}
        </Row>
        <TextCommitField key={rev} title="Dash" value={p.dash} id="dash" onCommit={(text) => {
          const dash = dashChange(text, p.dash);
          if (dash !== undefined) set({ dash }); else reset();
        }} />
        <Row label="Cap">
          <span className="insp-segmented" role="radiogroup" aria-label="Line cap">
            {LINE_CAPS.map((cap) => (
              <button key={cap} type="button" role="radio" aria-checked={p.cap === cap} className={p.cap === cap ? 'on' : ''}
                onClick={() => { if (p.cap !== cap) set({ cap }); }}>{cap[0]!.toUpperCase() + cap.slice(1)}</button>
            ))}
          </span>
        </Row>
        <Hint>A colour is written as the attribute; a theme token as inline style, so it follows the theme and dark passages.</Hint>
      </Section>
      {c && <ConnectorInspector o={o} c={c} />}
      {canAttach(svg) && <AttachLine o={o} />}
    </div>
  );
}

/** A paint: a colour well (a hex attribute), and a menu of None and the theme tokens (inline style). */
function PaintRow({ label, id, value, onChange }: { label: string; id: string; value: string; onChange: (v: string) => void }) {
  // Commits on blur, so dragging in the colour picker makes one edit, not one per step.
  const well = HEX.test(value) ? value.toLowerCase() : '#000000';
  const choice = value === 'none' || THEME_TOKENS.some((t) => t.value === value) ? value : CUSTOM;
  return (
    <Row label={label}>
      <input type="color" title={`${label} colour`} aria-label={`${label} colour`} data-id={`inspector.${id}`}
        key={value} defaultValue={well} onBlur={(e) => { const pick = wellPick(e.target.value, value); if (pick) onChange(pick); }} />
      <select aria-label={`${label} paint`} value={choice} onChange={(e) => { if (e.target.value !== CUSTOM) onChange(e.target.value); }}>
        <option value={CUSTOM}>Colour</option>
        <option value="none">None</option>
        {THEME_TOKENS.map((t) => <option key={t.name} value={t.value}>{t.name}</option>)}
      </select>
    </Row>
  );
}
