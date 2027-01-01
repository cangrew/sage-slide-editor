// The Effect Options panel (Direct Building B6.7): one build step's timing and its preset's params,
// built from the inspector's controls. Each change commits one anim.set, so one undo step.
import type { BuildRow, StepStart } from '@sage/app-core/animation-model';
import type { Preset } from '@sage/app-core/preset-protocol';
import { NumberField, Row, Section, TextCommitField } from '../thumbs/inspector-controls.tsx';
import { send } from '../store.ts';
import { EASES, optionsView, setCommand, type OptionPatch, type ParamControl } from './options-model.ts';

const STARTS: [StepStart, string][] = [['beat', 'With Beat'], ['with', 'With Previous'], ['after', 'After Previous']];

interface Props { row: BuildRow; preset: Preset | null; canEdit: boolean }

function Choice({ value, options, id, onChange }: { value: string; options: [string, string][]; id: string; onChange: (v: string) => void }) {
  return (
    <select value={value} data-id={`animations.options.${id}`} onChange={(e) => onChange(e.target.value)}>
      {options.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
    </select>
  );
}

function ParamRow({ control: c, commit }: { control: ParamControl; commit: (v: unknown) => void }) {
  if (c.kind === 'color') return <TextCommitField title={c.label} value={c.value} id={`anim.param.${c.key}`} onCommit={commit} />;
  return (
    <Row label={c.label}>
      {c.kind === 'number'
        ? <NumberField label="" value={c.value} id={`anim.param.${c.key}`} onCommit={commit} />
        : <Choice value={c.value} options={c.options.map((o) => [o, o])} id={`param.${c.key}`} onChange={commit} />}
    </Row>
  );
}

export function EffectOptions({ row, preset, canEdit }: Props) {
  const v = optionsView(row, preset);
  const commit = (patch: OptionPatch) => send(setCommand(row, patch, preset));
  const custom = v.ease !== null && !(EASES as readonly string[]).includes(v.ease) ? [v.ease] : [];
  const eases = [['', 'Default'], ...[...EASES, ...custom].map((e): [string, string] => [e, e])] satisfies [string, string][];
  return (
    <fieldset className="anim-options" disabled={!canEdit}>
      <Section title="Timing" detail={row.label}>
        <Row label="Start"><Choice value={v.start} options={STARTS} id="start" onChange={(s) => commit({ start: s as StepStart })} /></Row>
        <Row label="Delay"><NumberField label="s" value={v.delay} id="anim.delay" onCommit={(t) => commit({ t })} /></Row>
        {v.timed && <Row label="Duration"><NumberField label="s" value={v.duration} id="anim.dur" onCommit={(dur) => commit({ dur })} /></Row>}
        {v.timed && <Row label="Easing"><Choice value={v.ease ?? ''} options={eases} id="ease" onChange={(e) => commit({ ease: e || null })} /></Row>}
        {v.repeat !== null && <Row label="Repeat"><NumberField label="times" value={v.repeat} id="anim.repeat" onCommit={(repeat) => commit({ repeat })} /></Row>}
        {v.stagger !== null && <Row label="Stagger"><NumberField label="s" value={v.stagger} id="anim.stagger" onCommit={(stagger) => commit({ stagger })} /></Row>}
      </Section>
      {v.params.length > 0 && (
        <Section title="Effect" detail={preset?.name}>
          {v.params.map((c) => <ParamRow key={c.key} control={c} commit={(value) => commit({ params: { [c.key]: value as never } })} />)}
        </Section>
      )}
    </fieldset>
  );
}
