// The inspector's Object tab for a selected SVG part (C2b): its paint (Fill, Stroke, width,
// dash and cap) and, for a text, its Content (setText), Size, Weight and Anchor (setSvgAttrs),
// each change one edit and one undo.
import { useReducer } from 'react';
import type { CanvasObject, CanvasSvgInfo } from '@sage/app-core/inspector-canvas';
import { describeCanvasObject } from '@sage/app-core/inspector-canvas';
import { applyEdit, Hint, NumberField, Row, Section, TextCommitField } from './inspector-controls.tsx';
import { THEME_TOKENS } from './inspector-model.ts';
import {
  dashChange, LINE_CAPS, shapePaint, shapePaintOp, shapeText, svgTextContentOp, svgTextHint, svgTextStyleOp, svgWeightOption,
  TEXT_ANCHORS, wellPick, type ShapePaint,
} from './shape-model.ts';

const HEX = /^#[0-9a-f]{6}$/i;
const CUSTOM = 'custom';

export function ShapeInspector({ o, svg }: { o: CanvasObject; svg: CanvasSvgInfo }) {
  const p = shapePaint(svg);
  const set = (change: Partial<ShapePaint>) => applyEdit(shapePaintOp(o.id, change));
  // Bumped when a typed width or dash is refused, so the field remounts showing the part's value.
  const [rev, reset] = useReducer((n: number) => n + 1, 0);
  return (
    <div className="insp-stack">
      <div className="insp-object">
        <span className="insp-object-id" title={o.id}>{describeCanvasObject(o.id)}</span>
        <span className="insp-tag">{svg.kind}</span>
      </div>
      {svg.kind === 'text' || svg.kind === 'tspan' ? <TextSection o={o} svg={svg} /> : null}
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
          <Segmented label="Line cap" options={LINE_CAPS} on={p.cap} pick={(cap) => set({ cap })} />
        </Row>
        <Hint>A colour is written as the attribute; a theme token as inline style, so it follows the theme and dark passages.</Hint>
      </Section>
    </div>
  );
}

/** A text's Content, Size, Weight and Anchor. */
function TextSection({ o, svg }: { o: CanvasObject; svg: CanvasSvgInfo }) {
  const t = shapeText(o, svg);
  const [rev, reset] = useReducer((n: number) => n + 1, 0);
  const { content } = t;
  const weight = svgWeightOption(t.weight);
  return (
    <Section title="Text">
      {content === undefined
        ? <Hint>{svgTextHint(svg)}</Hint>
        : <TextCommitField title="Content" value={content} id="svgText" onCommit={(typed) => {
            const op = svgTextContentOp(o.id, typed, content);
            if (op) applyEdit(op);
          }} />}
      <Row label="Size">
        <NumberField key={rev} label="px" value={t.size} id="fontSize" onCommit={(size) => { if (size > 0) applyEdit(svgTextStyleOp(o.id, { size })); else reset(); }} />
      </Row>
      <Row label="Weight">
        <Segmented label="Font weight" options={['normal', 'bold']} on={weight.on} exact={weight.exact}
          pick={(weight) => applyEdit(svgTextStyleOp(o.id, { weight }))} />
      </Row>
      <Row label="Anchor">
        <Segmented label="Text anchor" options={TEXT_ANCHORS} on={t.anchor} pick={(anchor) => applyEdit(svgTextStyleOp(o.id, { anchor }))} />
      </Row>
    </Section>
  );
}

/** A row of radio buttons; a click on the chosen one does nothing, unless it only approximates the value (not exact). */
function Segmented<T extends string>({ label, options, on, pick, exact = true }: {
  label: string; options: readonly T[]; on: T; pick: (v: T) => void; exact?: boolean;
}) {
  return (
    <span className="insp-segmented" role="radiogroup" aria-label={label}>
      {options.map((v) => (
        <button key={v} type="button" role="radio" aria-checked={on === v} className={on === v ? 'on' : ''}
          onClick={() => { if (on !== v || !exact) pick(v); }}>{v[0]!.toUpperCase() + v.slice(1)}</button>
      ))}
    </span>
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
