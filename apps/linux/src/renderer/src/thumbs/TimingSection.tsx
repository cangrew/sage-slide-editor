// The Object tab's Timing section (Direct Building A9.4): when and how the selected element appears
// and leaves, with the entrance and exit presets of the loaded catalog. Each change is one
// build.timing command, so it is one undo even when the step moves between beats.
import type { CommandOf } from '../../../shared/commands.ts';
import { knownPresets, presetChoices, type PresetCardView } from '../../../shared/state/animations.ts';
import { send, useAppState } from '../store.ts';
import { Hint, NumberField, Row, Section } from './inspector-controls.tsx';
import { currentBeat, timingModel, type TimingModel, type TimingSideView } from './inspector-model.ts';

type TimingChange = Omit<CommandOf<'build.timing'>, 'type' | 'id'>;
type SideChange = Exclude<NonNullable<TimingChange['leaves']>, 'never'>;
const NEVER = 'never';

/** build.timing's element ids are plain CSS identifiers; an address without an id has no Timing. */
export const hasTimingId = (id: string): boolean => /^[A-Za-z_][\w-]*$/.test(id);

export function TimingSection({ id }: { id: string }) {
  const s = useAppState();
  const { catalog } = s.animations;
  const spine = s.thumbs.spine;
  const m = timingModel(spine, id, knownPresets(catalog));
  const here = currentBeat(s.document.holds, s.playback.selectedHold, spine)?.ref;
  const timing = (change: TimingChange) => send({ type: 'build.timing', id, ...change });
  const appears = (change: SideChange) => timing({ appears: change });
  const leaves = (change: SideChange) => timing({ leaves: change });
  return (
    <Section title="Timing">
      <Row label="Appears">
        <BeatPicker label="Appears on beat" m={m} value={m.appears?.beat ?? ''} onPick={(beat) => appears({ beat })} />
        <button type="button" disabled={!here || here === m.appears?.beat} title="Appear on the beat the canvas shows"
          onClick={() => here && appears({ beat: here })}>Appear here</button>
      </Row>
      {m.appears ? <SideRows side={m.appears} presets={presetChoices(catalog, 'entrance')} what="Appears" onChange={appears} />
        : <Hint>No entrance step yet: choose a beat to give it one.</Hint>}
      <Row label="Leaves">
        <BeatPicker label="Leaves on beat" m={m} value={m.leaves?.beat ?? NEVER}
          onPick={(beat) => (beat === NEVER ? timing({ leaves: NEVER }) : leaves({ beat }))} never />
        <button type="button" disabled={!here || here === m.leaves?.beat} title="Leave on the beat the canvas shows"
          onClick={() => here && leaves({ beat: here })}>Leave here</button>
      </Row>
      {m.leaves && <SideRows side={m.leaves} presets={presetChoices(catalog, 'exit')} what="Leaves" onChange={leaves} />}
      <Row label="">
        <button type="button" className="insp-link" title="Show this element's animations"
          onClick={() => send({ type: 'animations.show' })}>Animations ({m.count})</button>
      </Row>
    </Section>
  );
}

function BeatPicker({ label, m, value, onPick, never }: { label: string; m: TimingModel; value: string; onPick: (beat: string) => void; never?: boolean }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => { if (e.target.value) onPick(e.target.value); }}>
      {never ? <option value={NEVER}>Never</option> : value === '' && <option value="" disabled>Choose a beat</option>}
      {m.beats.map((b) => <option key={b.ref} value={b.ref}>{b.label}</option>)}
    </select>
  );
}

/** The delay and the preset of one side's step. A step that is no preset shows its effect, not offered again. */
function SideRows({ side, presets, what, onChange }: { side: TimingSideView; presets: readonly PresetCardView[]; what: string; onChange: (c: SideChange) => void }) {
  const offered = side.preset === null || presets.some((p) => p.id === side.preset);
  return (
    <>
      <Row label="Delay">
        <NumberField label="s" value={side.t ?? 0} id={`timing.${what.toLowerCase()}.t`} onCommit={(t) => onChange({ t })} />
      </Row>
      <Row label="Preset">
        <select aria-label={`${what} preset`} value={side.preset ?? ''} onChange={(e) => { if (e.target.value) onChange({ preset: e.target.value }); }}>
          {side.preset === null && <option value="" disabled>{side.label}</option>}
          {!offered && <option value={side.preset!} disabled>{side.label}</option>}
          {presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </Row>
    </>
  );
}
