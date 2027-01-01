// The inspector's Object tab (ObjectInspector in InspectorView.swift): the selected object's
// position and size, text style, size, alignment and font, its content, an image's source, and an arrow's style.
import { describeCanvasObject, type CanvasObject } from '@sage/app-core/inspector-canvas';
import { styleArgsPx, type PxStyle } from '@sage/app-core/edit-protocol';
import type { CommandOf } from '../../../shared/commands.ts';
import { altCommit } from '../../../shared/commands/build.ts';
import { send, useAppState } from '../store.ts';
import { applyEdit, EmptyHint, Hint, NumberField, Row, Section, TextCommitField } from './inspector-controls.tsx';
import { fillBorderFromPaint, fillBorderOp, inlineFillToken, opacityAllowed, primaryFamily, type FillBorder } from './inspector-model.ts';
import { FillBorderSection } from './FillBorderSection.tsx';
import { ArrowSection, isArrow } from './ArrowSection.tsx';

const setStyle = (id: string, px: PxStyle) => applyEdit({ op: 'setStyle', args: { id, style: styleArgsPx(px) } });
const format = (f: CommandOf<'canvas.format'>['format']) => send({ type: 'canvas.format', format: f });
const HEX = /^#[0-9a-f]{6}$/i;
/** The Stack row: label, tooltip (with its shortcut) and direction, front to back, as in Format > Arrange. */
const STACK_BUTTONS: readonly [string, string, CommandOf<'build.arrange'>['to']][] = [
  ['Front', 'Bring to Front (Ctrl+Shift+])', 'front'],
  ['Forward', 'Bring Forward (Ctrl+])', 'forward'],
  ['Backward', 'Send Backward (Ctrl+[)', 'backward'],
  ['Back', 'Send to Back (Ctrl+Shift+[)', 'back'],
];

const commitFillBorder = (ids: readonly string[], change: Partial<FillBorder>) => {
  const op = fillBorderOp(ids, change);
  if (op) applyEdit(op);
};

export function ObjectInspector() {
  const s = useAppState();
  const o = s.editing.selection;
  const el = s.editing.element;
  if (!s.editing.canEdit) return <EmptyHint title="Read-only talk">Editing needs a beat-format talk (talk.json).</EmptyHint>;
  if (!o) {
    return (
      <EmptyHint title="Nothing selected">
        Pause the film and click an object on the canvas, or press Tab to cycle through them. Drag to move, use the handles to resize, click selected text to type in it.
      </EmptyHint>
    );
  }
  return (
    <div className="insp-stack">
      <div className="insp-object">
        <span className="insp-object-id" title={o.id}>{describeCanvasObject(o.id)}</span>
        <span className="insp-tag">{o.tag}</span>
      </div>
      <Section title="Arrange">
        <Row label="Position" disabled={!o.movable}>
          <NumberField label="X" value={o.left} id="x" onCommit={(v) => setStyle(o.id, { left: v, top: o.top })} />
          <NumberField label="Y" value={o.top} id="y" onCommit={(v) => setStyle(o.id, { left: o.left, top: v })} />
        </Row>
        <Row label="Size" disabled={!o.movable}>
          <NumberField label="W" value={o.width} id="w" onCommit={(v) => setStyle(o.id, { width: v })} />
          <NumberField label="H" value={o.height} id="h" onCommit={(v) => setStyle(o.id, { height: v })} />
        </Row>
        <Row label="Stack" disabled={s.playback.playing || s.editing.textEditing !== null}>
          <span className="insp-segmented" role="group" aria-label="Stacking order">
            {STACK_BUTTONS.map(([label, title, to]) => (
              <button key={to} type="button" title={title}
                onClick={() => send({ type: 'build.arrange', to })}>{label}</button>
            ))}
          </span>
        </Row>
        {!o.movable && <Hint>Not positioned (no position:absolute), so it moves with its container.</Hint>}
      </Section>
      {/* An arrow's stroke and heads belong to its own section (A9.6). */}
      {/* opacityAllowed is null (unknown, no hint) while talk.element is fetching or cannot read the selection. */}
      {o.paint && o.tag !== 'x-arrow' && (
        <FillBorderSection ids={[o.id]} values={fillBorderFromPaint(o.paint)} computedBorderStyle={o.paint.borderStyle}
          activeToken={el ? inlineFillToken(el.html) : undefined}
          opacityAllowed={el ? opacityAllowed({ id: o.id, html: el.html }, el.builds) : null}
          onCommit={(change) => commitFillBorder([o.id], change)} />
      )}
      {isArrow(o) ? <ArrowSection o={o} /> : <TextSection o={o} />}
      {o.tag === 'img' && (
        <Section title="Image">
          <TextCommitField title="Source" value={o.src ?? ''} id="src" onCommit={(v) => applyEdit({ op: 'setAttr', args: { id: o.id, name: 'src', value: v } })} />
          <button type="button" className="small" title="Choose another image file" data-id="inspector.replaceImage" onClick={() => send({ type: 'build.replaceImage' })}>Replace…</button>
          <TextCommitField title="Alt text" value={o.alt ?? ''} unset={o.alt === undefined} placeholder="none" id="alt" onCommit={(v) => { const op = altCommit(o.id, o.alt, v); if (op) applyEdit(op); }} />
        </Section>
      )}
    </div>
  );
}

function TextSection({ o }: { o: CanvasObject }) {
  const s = useAppState();
  const ts = s.editing.textState;
  // The selected range's state while editing one, else the element's (formatState).
  const st = ts?.range && ts.id === o.id ? ts : o.text;
  const color = st?.color ?? '';
  const family = o.text?.family ?? '';
  return (
    <Section title="Text">
      {o.editable && (
        <Row label="Style">
          <span className="insp-toggles">
            <button type="button" className={st?.bold ? 'on' : ''} title="Bold (Ctrl+B)" aria-pressed={!!st?.bold} onClick={() => format({ kind: 'bold' })}><b>B</b></button>
            <button type="button" className={st?.italic ? 'on' : ''} title="Italic (Ctrl+I)" aria-pressed={!!st?.italic} onClick={() => format({ kind: 'italic' })}><i>I</i></button>
            <button type="button" className={st?.underline ? 'on' : ''} title="Underline (Ctrl+U)" aria-pressed={!!st?.underline} onClick={() => format({ kind: 'underline' })}><u>U</u></button>
          </span>
          <input type="color" title="Text colour" aria-label="Text colour" value={HEX.test(color) ? color : '#ffffff'}
            onChange={(e) => format({ kind: 'color', value: e.target.value })} />
        </Row>
      )}
      <Row label="Size">
        <NumberField label="px" value={o.fontSize} id="font" onCommit={(v) => setStyle(o.id, { fontSize: v })} />
      </Row>
      {o.editable && (
        <>
          <Row label="Align">
            <span className="insp-segmented" role="radiogroup" aria-label="Alignment">
              {(['left', 'center', 'right'] as const).map((a) => (
                <button key={a} type="button" role="radio" aria-checked={(o.text?.align ?? 'left') === a}
                  className={(o.text?.align ?? 'left') === a ? 'on' : ''} title={a === 'center' ? 'Centre' : `Align ${a}`}
                  onClick={() => format({ kind: 'align', value: a })}>{a === 'left' ? 'Left' : a === 'center' ? 'Centre' : 'Right'}</button>
              ))}
            </span>
          </Row>
          <Row label="Font">
            <button type="button" className="insp-font" title={`Font: ${family}. Choose a font`}
              onClick={() => send({ type: 'fonts.picker.open', owner: 'element' })}>{primaryFamily(family)}</button>
          </Row>
        </>
      )}
      {o.editable && o.html !== undefined && (
        <>
          <TextCommitField title="Content" value={o.html} id="text" multiline onCommit={(v) => applyEdit({ op: 'setText', args: { id: o.id, html: v } })} />
          <Hint>Inline tags (&lt;b&gt;, &lt;span class=…&gt;) are kept. Click the selected text on the canvas, or just type, to edit it in place; select words to make only them bold or coloured.</Hint>
        </>
      )}
    </Section>
  );
}
