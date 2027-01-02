// One JS motion row of the Animation pane and the Timing section (Direct Building E5b). A literal
// row edits inline: an effect select (swaps within the method's family), t and dur fields, and
// delete, each committed through applyEdit as a cues-model op, and Move to Builds (E6.2), disabled
// with the reason when the cue cannot move. A locked row explains why, with
// file:line and how many times it ran, and may offer to ask Claude. Clicking a row selects its target.
import type { Cue } from '@sage/app-core/cues-protocol';
import { EFFECT_FAMILIES, lockText, OPTION_DEFAULTS, removeCue, retime, setDur, swapEffect } from '@sage/app-core/cues-model';
import { send } from '../store.ts';
import { applyEdit, NumberField } from './inspector-controls.tsx';

interface Props {
  cue: Cue; selected?: boolean; onAsk?: (cue: Cue) => void;
  /** Why the cue cannot move into the builds (null: it can); absent, the row offers no move. */
  moveBlocker?: string | null;
}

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

// Clicks on the fields edit the cue; they stay out of the row's select-the-target click.
function moveItem(cue: Cue, key: NonNullable<Cue['key']>, blocker: string | null) {
  return (
    <button type="button" className="small cue-to-build" disabled={blocker !== null}
      title={blocker ?? 'Move this animation into the builds'}
      onClick={() => send({ type: 'motion.toBuild', ref: cue.beat, key })}>Move to Builds</button>
  );
}

function editableBody(cue: Cue, key: NonNullable<Cue['key']>, moveBlocker: Props['moveBlocker']) {
  const dur = durOf(cue);
  return (
    <div className="cue-fields" onClick={(e) => e.stopPropagation()}>
      {effectField(cue)}
      {cue.t !== null && cue.editable.includes('t') && <NumberField label="t" value={cue.t} id={fieldId(cue, key, 't')} onCommit={(v) => applyEdit(retime(cue, v))} />}
      {dur !== null && cue.editable.includes('dur') && <NumberField label="dur" value={dur} id={fieldId(cue, key, 'dur')} onCommit={(v) => applyEdit(setDur(cue, v))} />}
      {moveBlocker !== undefined && moveItem(cue, key, moveBlocker)}
      <button type="button" className="small cue-delete" aria-label="Delete" title="Delete this animation" onClick={() => applyEdit(removeCue(cue))}>✕</button>
    </div>
  );
}

/** Body of a row with nothing to edit here: a build step, or a JS row with no cue key. */
const readOnlyBody = (cue: Cue) => <span className="cue-method">{cue.method}</span>;

function body(cue: Cue, onAsk: Props['onAsk'], moveBlocker: Props['moveBlocker']) {
  if (cue.lock !== null) return lockedBody(cue, onAsk);
  if (cue.origin !== 'js' || cue.key === undefined) return readOnlyBody(cue);
  return editableBody(cue, cue.key, moveBlocker);
}

export function CueRow({ cue, selected = false, onAsk, moveBlocker }: Props) {
  const id = targetId(cue);
  const locked = cue.lock !== null;
  return (
    <div className={`cue-row${selected ? ' selected' : ''}${locked ? ' locked' : ''}`} role="listitem"
      aria-label={`${cue.method} ${cue.sel ?? ''}`.trim()}
      onClick={() => { if (id !== null) send({ type: 'canvas.selectObject', id }); }}>
      <span className="cue-sel" title={cue.sel ?? undefined}>{cue.sel ?? cue.method}</span>
      {body(cue, onAsk, moveBlocker)}
    </div>
  );
}
