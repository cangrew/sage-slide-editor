// The Effect Options panel (Direct Building B6.7): one build step's timing and its preset's params,
// built from the inspector's controls. Each change commits one anim.set, so one undo step.
import { useState } from 'react';
import type { BuildRow, StepStart } from '@sage/app-core/animation-model';
import type { Preset } from '@sage/app-core/preset-protocol';
import { NumberField, Row, Section, TextCommitField } from '../thumbs/inspector-controls.tsx';
import { send } from '../store.ts';
import { colourValue, easeChoices, optionsView, setCommand, startChoices, type OptionPatch, type ParamControl } from './options-model.ts';

interface Props { row: BuildRow; preset: Preset | null; canEdit: boolean }

/** Every control's data-id is inspector.anim.<id>, the prefix NumberField and TextCommitField add. */
function Choice({ value, options, id, onChange }: { value: string; options: [string, string][]; id: string; onChange: (v: string) => void }) {
  return (
    <select value={value} data-id={`inspector.anim.${id}`} onChange={(e) => onChange(e.target.value)}>
      {options.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
    </select>
  );
}

/** A colour core would not play is refused: the field remounts and shows the current value again. */
function ColourRow({ control: c, commit }: { control: Extract<ParamControl, { kind: 'color' }>; commit: (v: string | null) => void }) {
  const [revision, setRevision] = useState(0);
  const onCommit = (text: string) => {
    const value = colourValue(text);
    if (value === undefined) setRevision((r) => r + 1);
    else commit(value);
  };
  return <TextCommitField key={revision} title={c.label} value={c.value} id={`anim.param.${c.key}`} onCommit={onCommit} />;
}

function ParamRow({ control: c, commit }: { control: ParamControl; commit: (v: string | number | null) => void }) {
  if (c.kind === 'color') return <ColourRow control={c} commit={commit} />;
  return (
    <Row label={c.label}>
      {c.kind === 'number'
        ? <NumberField label={c.label} value={c.value} id={`anim.param.${c.key}`} onCommit={commit} />
        : <Choice value={c.value} options={c.options.map((o) => [o, o])} id={`param.${c.key}`} onChange={commit} />}
    </Row>
  );
}

export function EffectOptions({ row, preset, canEdit }: Props) {
  const v = optionsView(row, preset);
  const commit = (patch: OptionPatch) => send(setCommand(row, patch, preset));
  return (
    <fieldset className="anim-options" disabled={!canEdit}>
      <Section title="Timing" detail={row.label}>
        <Row label="Start"><Choice value={v.start} options={startChoices(v.start)} id="start" onChange={(s) => commit({ start: s as StepStart })} /></Row>
        <Row label="Delay"><NumberField label="s" value={v.delay} id="anim.delay" onCommit={(t) => commit({ t })} /></Row>
        {v.timed && <Row label="Duration"><NumberField label="s" value={v.duration} id="anim.dur" onCommit={(dur) => commit({ dur })} /></Row>}
        {v.eased && <Row label="Easing"><Choice value={v.ease ?? ''} options={easeChoices(v.ease)} id="ease" onChange={(e) => commit({ ease: e || null })} /></Row>}
        {v.repeat !== null && <Row label="Repeat"><NumberField label="times" value={v.repeat} id="anim.repeat" onCommit={(repeat) => commit({ repeat })} /></Row>}
        {v.stagger !== null && <Row label="Stagger"><NumberField label="s" value={v.stagger} id="anim.stagger" onCommit={(stagger) => commit({ stagger })} /></Row>}
      </Section>
      {v.params.length > 0 && (
        <Section title="Effect" detail={preset?.name}>
          {v.params.map((c) => <ParamRow key={c.key} control={c} commit={(value) => commit({ params: { [c.key]: value } })} />)}
        </Section>
      )}
    </fieldset>
  );
}
