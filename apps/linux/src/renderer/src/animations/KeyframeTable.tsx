// The keyframe table (Direct Building B8.4): one row per keyframe, an offset column and one column per
// property any keyframe sets. A blank cell deletes that property; offsets must stay sorted in 0..1.
import { useEffect, useState } from 'react';
import {
  addKeyframe, removeKeyframe, setKeyframeValue, type Keyframe, type PresetDraft,
} from '@sage/app-core/preset-editor';
import {
  NEW_VALUES, PROP_HINTS, cellValue, checkOffset, impliedOffsets, offsetValue, keyframeColumns, pickableProps, type ColumnProp,
} from './keyframe-table-model.ts';

type Edit = (d: PresetDraft) => PresetDraft;

export function KeyframeTable({ call, kf, edit }: { call: number; kf: readonly Keyframe[]; edit: (e: Edit) => void }) {
  const columns = keyframeColumns(kf);
  const implied = impliedOffsets(kf);
  const setOffset = (k: number, value: number | undefined) =>
    edit((d) => { checkOffset(kf, k, value); return setKeyframeValue(d, call, k, 'offset', value); });
  const dropColumn = (p: ColumnProp) =>
    edit((d) => kf.reduce((acc, _, k) => setKeyframeValue(acc, call, k, p, undefined), d));
  return (
    <div className="keyframe-table">
      <table>
        <thead>
          <tr>
            <th>offset</th>
            {columns.map((p) => (
              <th key={p}>{p} <button type="button" aria-label={`Remove ${p}`} onClick={() => dropColumn(p)}>×</button></th>
            ))}
            <th />
          </tr>
        </thead>
        <tbody>
          {kf.map((frame, k) => (
            <tr key={k}>
              <td><OffsetInput k={k} offset={frame.offset} implied={implied[k]!} onCommit={(v) => setOffset(k, v)} /></td>
              {columns.map((p) => (
                <td key={p}><input aria-label={`${p} ${k + 1}`} placeholder={PROP_HINTS[p]} value={String(frame[p] ?? '')}
                  onChange={(e) => edit((d) => setKeyframeValue(d, call, k, p, cellValue(e.target.value)))} /></td>
              ))}
              <td><button type="button" aria-label={`Remove keyframe ${k + 1}`} disabled={kf.length === 1}
                onClick={() => edit((d) => removeKeyframe(d, call, k))}>Remove</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="field-row">
        <button type="button" onClick={() => edit((d) => addKeyframe(d, call, kf.length))}>Add Keyframe</button>
        <PropPicker columns={columns} onPick={(p) => edit((d) => setKeyframeValue(d, call, 0, p, NEW_VALUES[p]))} />
      </div>
    </div>
  );
}

/**
 * An offset cell that keeps its text locally and commits on blur or Enter, so a partly typed value
 * (the "0" of "0.45") is never checked against the neighbours. A refused commit shows the stored offset again.
 */
function OffsetInput({ k, offset, implied, onCommit }:
  { k: number; offset: number | undefined; implied: number; onCommit: (v: number | undefined) => void }) {
  const stored = offset === undefined ? '' : String(offset);
  const [text, setText] = useState(stored);
  useEffect(() => setText(stored), [stored]);
  const commit = () => {
    if (text === stored) return;
    setText(stored);
    onCommit(offsetValue(text));
  };
  return (
    <input type="number" min={0} max={1} step={0.05} aria-label={`Offset ${k + 1}`} placeholder={implied.toFixed(2)}
      value={text} onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />
  );
}

/** Adds a whitelisted property as a column; only properties not yet in the table are offered. */
function PropPicker({ columns, onPick }: { columns: readonly ColumnProp[]; onPick: (p: ColumnProp) => void }) {
  const props = pickableProps(columns);
  return (
    <select aria-label="Add property" value="" disabled={props.length === 0}
      onChange={(e) => { if (e.target.value) onPick(e.target.value as ColumnProp); }}>
      <option value="">Add property…</option>
      {props.map((p) => <option key={p} value={p}>{p}</option>)}
    </select>
  );
}
