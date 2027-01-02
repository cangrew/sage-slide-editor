// The Object tab's Fill & Border section: theme swatches and a colour for the fill, the border's
// width, style and colour, the corner radius and the opacity. It edits `ids` through onCommit, so
// the same section serves one element now and a multi-selection later.
import { useEffect, useRef, useState } from 'react';
import { Hint, NumberField, Row, Section } from './inspector-controls.tsx';
import { MotionLockHint, MotionUnknownHint } from './TimingSection.tsx';
import {
  BORDER_STYLES, THEME_TOKENS, commitQueue, isBorderless, withVisibleBorder, type FillBorder, type ThemeToken,
} from './inspector-model.ts';

/** How long a dragged colour or slider rests before it commits, so a drag is one undo step. */
const DEBOUNCE_MS = 300;
const HEX = /^#[0-9a-f]{6}$/i;
const OPACITY_REASON = 'Starts hidden until its entrance (data-a): give it an entrance build step to set opacity.';

export interface FillBorderSectionProps {
  ids: readonly string[];
  values: FillBorder;
  /** The canvas's raw border-style, which may be one the select cannot offer (double, groove). */
  computedBorderStyle: string;
  /** Whether an inline opacity is safe (inspector-model opacityAllowed); null while not yet known. */
  opacityAllowed: boolean | null;
  /** Ask Claude about the JS that animates the opacity (inspector-model lockFor); absent when nothing locks it. */
  onAskMotion?: () => void;
  /** The motion rows are not known (inspector-model lockFor), so the opacity is locked until they load. */
  motionUnknown?: boolean;
  /** The token the inline fill names (inspector-model inlineFillToken); the canvas only reports computed colours. */
  activeToken?: ThemeToken;
  onCommit: (change: Partial<FillBorder>) => void;
}

/** The section's one commit queue; a waiting commit fires on unmount. */
function useCommitQueue() {
  const queue = useRef(commitQueue(DEBOUNCE_MS)).current;
  useEffect(() => queue.flush, [queue]);
  return queue;
}

type Queue = ReturnType<typeof commitQueue>;

/** A colour that commits when the drag rests, or at once when the input loses focus. */
function ColorInput({ label, value, id, queue, onCommit }: { label: string; value: string | null; id: string; queue: Queue; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState(value ?? '');
  useEffect(() => setDraft(value ?? ''), [value]);
  return (
    <input type="color" title={label} aria-label={label} data-id={`inspector.${id}`} value={HEX.test(draft) ? draft : '#ffffff'}
      onChange={(e) => { const v = e.target.value; setDraft(v); queue.later(() => onCommit(v)); }} onBlur={queue.flush} />
  );
}

function OpacitySlider({ value, allowed, onAsk, unknown, queue, onCommit }: { value: number; allowed: boolean | null; onAsk?: () => void; unknown?: boolean; queue: Queue; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <>
      <Row label="Opacity" disabled={allowed !== true || onAsk !== undefined || unknown}>
        <input type="range" className="insp-slider" min={0} max={1} step={0.01} value={draft} aria-label="Opacity" data-id="inspector.opacity"
          onChange={(e) => { const v = Number(e.target.value); setDraft(v); queue.later(() => onCommit(v)); }}
          onPointerUp={queue.flush} onKeyUp={queue.flush} onBlur={queue.flush} />
        <span className="insp-unit">{Math.round(draft * 100)}%</span>
      </Row>
      {unknown ? <MotionUnknownHint what="its opacity" /> : onAsk ? <MotionLockHint ask={onAsk} what="its opacity" /> : allowed === false && <Hint>{OPACITY_REASON}</Hint>}
    </>
  );
}

export function FillBorderSection({ ids, values, computedBorderStyle, opacityAllowed, onAskMotion, motionUnknown, activeToken: token, onCommit }: FillBorderSectionProps) {
  const queue = useCommitQueue();
  // Immediate commits fire a waiting colour or opacity first, so the last choice lands last.
  const now = (change: Partial<FillBorder>) => queue.now(() => onCommit(change));
  const border = (change: Partial<FillBorder>) => withVisibleBorder(computedBorderStyle, change);
  const offered = (BORDER_STYLES as readonly string[]).includes(computedBorderStyle);
  const many = ids.length > 1;
  return (
    <Section title="Fill & Border" detail={many ? `${ids.length} objects` : undefined}>
      <Row label="Fill">
        <span className="insp-swatches" role="radiogroup" aria-label="Theme colours">
          {THEME_TOKENS.map((t) => (
            <button key={t.name} type="button" role="radio" aria-checked={token?.name === t.name} title={t.name}
              className={token?.name === t.name ? 'on' : ''} onClick={() => now({ fill: t.value })}>{t.name.slice(2)}</button>
          ))}
        </span>
        <ColorInput label="Fill colour" value={values.fill} id="fill" queue={queue} onCommit={(v) => onCommit({ fill: v })} />
        <button type="button" title="Clear the inline fill" onClick={() => now({ fill: null })}>None</button>
      </Row>
      <Row label="Border">
        {/* A browser zeroes the computed width of a borderless element, so it shows empty and any width commits. */}
        <NumberField label="px" value={isBorderless(computedBorderStyle) ? null : values.borderWidth} id="border-width" min={0}
          onCommit={(v) => now(border({ borderWidth: v }))} />
        <select aria-label="Border style" data-id="inspector.border-style" value={computedBorderStyle}
          onChange={(e) => now({ borderStyle: e.target.value as FillBorder['borderStyle'] })}>
          {!offered && <option value={computedBorderStyle} disabled>{computedBorderStyle}</option>}
          {BORDER_STYLES.map((b) => <option key={b} value={b}>{b}</option>)}
        </select>
        <ColorInput label="Border colour" value={values.borderColor} id="border-color" queue={queue} onCommit={(v) => onCommit(border({ borderColor: v }))} />
      </Row>
      <Row label="Radius">
        <NumberField label="px" value={values.radius} id="radius" min={0} onCommit={(v) => now({ radius: v })} />
      </Row>
      <OpacitySlider value={values.opacity ?? 1} allowed={opacityAllowed} onAsk={onAskMotion} unknown={motionUnknown} queue={queue} onCommit={(v) => onCommit({ opacity: v })} />
    </Section>
  );
}
