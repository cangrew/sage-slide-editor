// One JS motion row of the Animation pane and the Timing section (Direct Building E5b). A literal
// row edits inline: an effect select (swaps within the method's family), t and dur fields, and
// delete, each committed through applyEdit as a cues-model op, and an options popover for the
// method's option keys. A locked row explains why, with
// file:line and how many times it ran, and may offer to ask Claude. Clicking a row selects its target.
import { useEffect, useState } from 'react';
import type { Cue } from '@sage/app-core/cues-protocol';
import { InspectorFormat } from '@sage/app-core/inspector';
import {
  EFFECT_FAMILIES, lockText, OPTION_DEFAULTS, optionFields, removeCue, retime, setDur, setOpt, swapEffect,
  type CueOptValue, type OptionField,
} from '@sage/app-core/cues-model';
import { send } from '../store.ts';
import { applyEdit, NumberField } from './inspector-controls.tsx';

interface Props { cue: Cue; selected?: boolean; onAsk?: (cue: Cue) => void }

const ID_SELECTOR = /^#([\w-]+)$/;

/** The element id of the row's first target, when it is a plain #id selector. */
function targetId(cue: Cue): string | null {
  const m = ID_SELECTOR.exec(cue.targets[0] ?? '');
  return m ? m[1]! : null;
}

/** The written dur, else the method's default dur, else null (the method has no dur). */
function durOf(cue: Cue): number | null {
  if (cue.dur !== null) return cue.dur;
  const d = Object.hasOwn(OPTION_DEFAULTS, cue.method) ? OPTION_DEFAULTS[cue.method]!.dur : undefined;
  return typeof d === 'number' ? d : null;
}

// Plain functions, not components: the row's whole tree is built in one call, with no hooks.
const family = (method: string): readonly string[] => EFFECT_FAMILIES.find((f) => f.includes(method)) ?? [method];

function effectField(cue: Cue) {
  if (!cue.editable.includes('method')) return <span className="cue-method">{cue.method}</span>;
  return (
    <select className="cue-method" aria-label="Effect" value={cue.method}
      onChange={(e) => { if (e.target.value !== cue.method) applyEdit(swapEffect(cue, e.target.value)); }}>
      {family(cue.method).map((m) => <option key={m} value={m}>{m}</option>)}
    </select>
  );
}

function lockedBody(cue: Cue, onAsk: Props['onAsk']) {
  return (
    <div className="cue-locked">
      <span className="cue-lock" aria-hidden>Locked</span>
      <span className="cue-reason">{lockText(cue)}</span>
      {cue.count > 1 && <span className="cue-count" title={`Runs ${cue.count} times`}>×{cue.count}</span>}
      {onAsk && <button type="button" className="small" onClick={(e) => { e.stopPropagation(); onAsk(cue); }}>Ask Claude</button>}
    </div>
  );
}

/** A field id unique to the row (its beat plus its cue key), so automation finds this row's field. */
function fieldId(cue: Cue, key: NonNullable<Cue['key']>, field: string): string {
  return `cue-${field}.${cue.beat}.${key.method}.${key.sel ?? ''}.${key.nth}`;
}

const optText = (v: CueOptValue | undefined): string => (v === undefined || v === null ? '' : String(v));

/** What an option field's text means, read by the type of the key's default: an empty field is
 *  null (the key is removed), a number key needs a number, a boolean key true or false. */
function readOptEdit(text: string, placeholder: CueOptValue): CueOptValue | 'invalid' {
  const t = text.trim();
  if (t === '') return null;
  if (typeof placeholder === 'number') return InspectorFormat.parse(t) ?? 'invalid';
  if (typeof placeholder === 'boolean') return t === 'true' || t === 'false' ? t === 'true' : 'invalid';
  return t;
}

interface OptFieldProps {
  id: string; name: string; value: CueOptValue | undefined; placeholder: CueOptValue; disabled: boolean;
  /** Commits the field's text; false rejects it and the field reverts. */
  onCommit: (text: string) => boolean;
}

/** One option key: its written value, the default as placeholder; commits on Enter or blur. */
function OptField({ id, name, value, placeholder, disabled, onCommit }: OptFieldProps) {
  const [text, setText] = useState(optText(value));
  useEffect(() => setText(optText(value)), [value]);
  const commit = () => { if (text !== optText(value) && !onCommit(text)) setText(optText(value)); };
  return (
    <label className="cue-opt">
      <span>{name}</span>
      <input type="text" value={text} placeholder={optText(placeholder)} disabled={disabled} data-id={`inspector.${id}`}
        title={disabled ? 'Not a literal in the code' : undefined}
        onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }} />
    </label>
  );
}

function commitOpt(cue: Cue, field: OptionField, text: string): boolean {
  const v = readOptEdit(text, field.placeholder);
  if (v === 'invalid') return false;
  applyEdit(setOpt(cue, field.name, v));
  return true;
}

/** The method's option keys in a popover; a key the row cannot edit (not a literal) is disabled. */
function optionsPopover(cue: Cue, key: NonNullable<Cue['key']>) {
  const fields = optionFields(cue.method);
  if (fields.length === 0) return null;
  return (
    <details className="cue-opts">
      <summary title="Options">Options</summary>
      <div className="cue-opts-pop">
        {fields.map((f) => (
          <OptField key={f.name} id={fieldId(cue, key, `opt-${f.name}`)} name={f.name}
            value={Object.hasOwn(cue.opts, f.name) ? cue.opts[f.name] : undefined} placeholder={f.placeholder}
            disabled={!cue.editable.includes(f.name)} onCommit={(text) => commitOpt(cue, f, text)} />
        ))}
      </div>
    </details>
  );
}

// Clicks on the fields edit the cue; they stay out of the row's select-the-target click.
function editableBody(cue: Cue, key: NonNullable<Cue['key']>) {
  const dur = durOf(cue);
  return (
    <div className="cue-fields" onClick={(e) => e.stopPropagation()}>
      {effectField(cue)}
      {cue.t !== null && cue.editable.includes('t') && <NumberField label="t" value={cue.t} id={fieldId(cue, key, 't')} onCommit={(v) => applyEdit(retime(cue, v))} />}
      {dur !== null && cue.editable.includes('dur') && <NumberField label="dur" value={dur} id={fieldId(cue, key, 'dur')} onCommit={(v) => applyEdit(setDur(cue, v))} />}
      {optionsPopover(cue, key)}
      <button type="button" className="small cue-delete" aria-label="Delete" title="Delete this animation" onClick={() => applyEdit(removeCue(cue))}>✕</button>
    </div>
  );
}

/** Body of a row with nothing to edit here: a build step, or a JS row with no cue key. */
const readOnlyBody = (cue: Cue) => <span className="cue-method">{cue.method}</span>;

function body(cue: Cue, onAsk: Props['onAsk']) {
  if (cue.lock !== null) return lockedBody(cue, onAsk);
  if (cue.origin !== 'js' || cue.key === undefined) return readOnlyBody(cue);
  return editableBody(cue, cue.key);
}

export function CueRow({ cue, selected = false, onAsk }: Props) {
  const id = targetId(cue);
  const locked = cue.lock !== null;
  return (
    <div className={`cue-row${selected ? ' selected' : ''}${locked ? ' locked' : ''}`} role="listitem"
      aria-label={`${cue.method} ${cue.sel ?? ''}`.trim()}
      onClick={() => { if (id !== null) send({ type: 'canvas.selectObject', id }); }}>
      <span className="cue-sel" title={cue.sel ?? undefined}>{cue.sel ?? cue.method}</span>
      {body(cue, onAsk)}
    </div>
  );
}
