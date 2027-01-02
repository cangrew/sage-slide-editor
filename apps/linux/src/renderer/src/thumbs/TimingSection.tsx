// The Object tab's Timing section (Direct Building A9.4): when and how the selected element appears
// and leaves, with the entrance and exit presets of the loaded catalog. Each change is one
// build.timing command, so it is one undo even when the step moves between beats. A literal JS
// entrance or exit shows as an editable CueRow instead.
import type { CommandOf } from '../../../shared/commands.ts';
import { knownPresets, presetChoices, type PresetCardView } from '../../../shared/state/animations.ts';
import { useState } from 'react';
import { send, useAppState } from '../store.ts';
import { CueRow } from './CueRow.tsx';
import { Hint, NumberField, Row, Section } from './inspector-controls.tsx';
import { askAboutCue, currentBeat, delayToCommit, jsTiming, lockFor, timingLockHint, timingModel, type TimingModel, type TimingSideView } from './inspector-model.ts';

type TimingChange = Omit<CommandOf<'build.timing'>, 'type' | 'id'>;
type SideChange = Exclude<NonNullable<TimingChange['leaves']>, 'never'>;
const NEVER = 'never';

export function TimingSection({ id }: { id: string }) {
  const s = useAppState();
  const { catalog } = s.animations;
  const spine = s.thumbs.spine;
  const m = timingModel(spine, id, knownPresets(catalog));
  const here = currentBeat(s.document.holds, s.playback.selectedHold, spine)?.ref;
  const timing = (change: TimingChange) => send({ type: 'build.timing', id, ...change });
  const appears = (change: SideChange) => timing({ appears: change });
  const leaves = (change: SideChange) => timing({ leaves: change });
  const motion = lockFor(id, s.motion);
  const js = jsTiming(id, s.motion);
  // Ask Claude names the locked row the hint is about, not a literal row shown editable beside it.
  const ask = js.lockedRow ? askAboutCue(id, js.lockedRow) : motion.ask.timing;
  const jsHint = (what: string) => <MotionLockHint what={what} ask={() => ask && send({ type: 'claude.askAbout', ...ask })} />;
  // A JS entrance or exit owns the element's timing (and unknown motion rows fail closed): a literal
  // one is edited inline as a cue row (E5.6), any other stays locked for Claude, and a side with no
  // cue row says why it is locked. build.timing cannot
  // create a side's step, or remove the exit, while a step of unknown kind exists.
  const appearsLocked = motion.timing || m.appearsLocked;
  const leavesLocked = motion.timing || m.leavesLocked;
  const lockHint = (m.appearsLocked || m.leavesLocked) && <LockHint animations={s.animations} />;
  return (
    <Section title="Timing">
      <Row label="Appears">
        <BeatPicker label="Appears on beat" m={m} disabled={appearsLocked} value={m.appears?.beat ?? ''} onPick={(beat) => appears({ beat })} />
        <button type="button" disabled={appearsLocked || !here || here === m.appears?.beat} title="Appear on the beat the canvas shows"
          onClick={() => here && appears({ beat: here })}>Appear here</button>
      </Row>
      {motion.unknown ? <MotionUnknownHint what="its timing" />
        : motion.timing ? (js.appears ? <CueRow cue={js.appears} /> : jsHint(js.leaves ? 'when it appears' : 'when it appears and leaves'))
        : m.appears ? <SideRows side={m.appears} presets={presetChoices(catalog, 'entrance')} what="Appears" onChange={appears} />
        : m.appearsLocked ? lockHint : <Hint>No entrance step yet: choose a beat to give it one.</Hint>}
      <Row label="Leaves">
        <BeatPicker label="Leaves on beat" m={m} disabled={leavesLocked} value={m.leaves?.beat ?? NEVER}
          onPick={(beat) => (beat === NEVER ? timing({ leaves: NEVER }) : leaves({ beat }))} never={m.unknown ? 'disabled' : 'enabled'} />
        <button type="button" disabled={leavesLocked || !here || here === m.leaves?.beat} title="Leave on the beat the canvas shows"
          onClick={() => here && leaves({ beat: here })}>Leave here</button>
      </Row>
      {motion.timing ? <>
          {js.leaves ? <CueRow cue={js.leaves} /> : js.appears && jsHint('when it leaves')}
          {js.appears && js.leaves && js.locked && jsHint('its other JS entrance or exit')}
        </>
        : (m.leaves ? <SideRows side={m.leaves} presets={presetChoices(catalog, 'exit')} what="Leaves" onChange={leaves} /> : !m.appearsLocked && lockHint)}
      <Row label="">
        {/* TODO(B6.4): open the pane in Element mode on this element, e.g. { type: 'animations.show', element: id },
            and count the element's JS rows too once the motion lock reads cues here (count uses no cues yet). */}
        <button type="button" className="insp-link" title="Show this element's animations"
          onClick={() => send({ type: 'animations.show' })}>Animations ({m.count})</button>
      </Row>
    </Section>
  );
}

/** Why Timing is read-only while Claude's JS owns the element, with the way to ask Claude to change it. */
export function MotionLockHint({ ask, what = 'when it appears and leaves' }: { ask: () => void; what?: string }) {
  return (
    <Hint>
      Claude's JS animates this element, so {what} cannot be edited here.{' '}
      <button type="button" className="insp-link" onClick={ask}>Ask Claude</button>
    </Hint>
  );
}

/** Why a control is read-only while the talk.cues rows are not known (not loaded yet, or the fetch failed). */
export function MotionUnknownHint({ what }: { what: string }) {
  return <Hint>The talk's motion rows are not available, so {what} cannot be edited here until they load.</Hint>;
}

function LockHint({ animations }: { animations: { loading: boolean; status: string | null } }) {
  return (
    <Hint>{timingLockHint(animations)}{animations.status && !animations.loading
      && <button type="button" className="insp-link" onClick={() => send({ type: 'animations.reload' })}>Reload presets</button>}</Hint>
  );
}

/** `never` adds the Never choice, disabled while build.timing would refuse to remove the exit. */
function BeatPicker({ label, m, value, onPick, never, disabled }: { label: string; m: TimingModel; value: string; onPick: (beat: string) => void; never?: 'enabled' | 'disabled'; disabled?: boolean }) {
  return (
    <select aria-label={label} value={value} disabled={disabled} onChange={(e) => { if (e.target.value) onPick(e.target.value); }}>
      {never ? <option value={NEVER} disabled={never === 'disabled' && value !== NEVER}>Never</option> : value === '' && <option value="" disabled>Choose a beat</option>}
      {m.beats.map((b) => <option key={b.ref} value={b.ref}>{b.label}</option>)}
    </select>
  );
}

/** The delay and the preset of one side's step. A plain effect step (no preset) shows its effect as a disabled choice. */
function SideRows({ side, presets, what, onChange }: { side: TimingSideView; presets: readonly PresetCardView[]; what: string; onChange: (c: SideChange) => void }) {
  // Each commit remounts the field, so a value main clamps, or one that changes nothing, does not stay shown.
  const [commits, setCommits] = useState(0);
  const commitDelay = (typed: number) => {
    setCommits((n) => n + 1);
    const t = delayToCommit(side.t, typed);
    if (t !== null) onChange({ t });
  };
  return (
    <>
      <Row label={side.relative ? 'Delay after previous' : 'Delay'}>
        <NumberField key={commits} label="s" value={side.t ?? 0} id={`timing.${what.toLowerCase()}.t`} onCommit={commitDelay} />
      </Row>
      <Row label="Preset">
        <select aria-label={`${what} preset`} value={side.preset ?? ''} onChange={(e) => { if (e.target.value) onChange({ preset: e.target.value }); }}>
          {side.preset === null && <option value="" disabled>{side.label}</option>}
          {presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </Row>
    </>
  );
}
