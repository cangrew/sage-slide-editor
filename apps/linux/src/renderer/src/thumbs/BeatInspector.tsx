// The inspector's Beat and Chapter tabs (BeatInspector and ChapterInspector in InspectorView.swift):
// the current beat's label, hold (with nudges and Auto), stretch, speaker notes and visibility;
// its chapter's label, dark passage, privacy, scene and beat count.
import { useState } from 'react';
import { InspectorFormat } from '@sage/app-core/inspector';
import { send, useAppState } from '../store.ts';
import { animationsLinkLabel, beatRowCount } from '../animations/animations-view.ts';
import { applyEdit, EmptyHint, Hint, NumberField, Row, Section, Switch, TextCommitField } from './inspector-controls.tsx';
import { currentBeat, currentRelativeHold, HOLD_NUDGES, nudgeLabel } from './inspector-model.ts';
import { NotesEditor } from './NotesEditor.tsx';

const DEFAULT_STRETCH = '1.25';

function useCurrent() {
  const s = useAppState();
  const { holds } = s.document;
  const sel = s.playback.selectedHold, spine = s.thumbs.spine;
  return { s, cur: currentBeat(holds, sel, spine), hold: currentRelativeHold(holds, sel, spine) };
}

export function BeatInspector() {
  const { s, cur, hold } = useCurrent();
  const [stretch, setStretch] = useState(DEFAULT_STRETCH);
  if (!cur) {
    return (
      <EmptyHint title="No beat here">
        {s.editing.canEdit ? 'Move the canvas to a hold to edit its beat.' : 'Editing needs a beat-format talk (talk.json).'}
      </EmptyHint>
    );
  }
  const { ref } = cur;
  const applyStretch = () => {
    const f = InspectorFormat.parse(stretch);
    if (f !== undefined && f > 0) applyEdit({ op: 'stretchBeat', args: { ref, factor: f } });
  };
  return (
    <div className="insp-stack">
      <Section title="Beat" detail={ref}>
        <TextCommitField title="Label" value={cur.beat.label} id="beat-label" onCommit={(v) => applyEdit({ op: 'setBeat', args: { ref, props: { label: v } } })} />
        <button type="button" className="small insp-link" data-id="inspector.animations" title="Show this beat's animations"
          onClick={() => send({ type: 'animations.show' })}>{animationsLinkLabel(beatRowCount(s.thumbs.spine, ref, s.animations.catalog))}</button>
      </Section>
      <Section title="Timing">
        {hold && (
          <div className="insp-hold">
            <div className="insp-hold-head">
              <span className="insp-label">Hold</span>
              <span className="insp-badge">{hold.auto ? 'Auto' : 'Explicit'}</span>
            </div>
            <div className="insp-hold-row">
              {HOLD_NUDGES.filter((d) => d < 0).map((d) => <Nudge key={d} refId={ref} value={hold.value} d={d} />)}
              <NumberField label="s" value={hold.value} id="hold" onCommit={(v) => applyEdit({ op: 'setHold', args: { ref, hold: Math.max(0, v) } })} />
              {HOLD_NUDGES.filter((d) => d > 0).map((d) => <Nudge key={d} refId={ref} value={hold.value} d={d} />)}
              {!hold.auto && (
                <button type="button" className="small" title="Remove the explicit hold" onClick={() => applyEdit({ op: 'setHold', args: { ref, hold: null } })}>Auto</button>
              )}
            </div>
            <Hint>Seconds after the beat starts (the previous hold).</Hint>
          </div>
        )}
        <hr />
        <Row label="Stretch">
          <input type="text" className="insp-stretch" value={stretch} aria-label="Stretch factor" data-id="inspector.stretch"
            onChange={(e) => setStretch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') applyStretch(); }} />
          <span className="insp-unit">×</span>
          <button type="button" className="small" onClick={applyStretch}>Apply</button>
        </Row>
        <Hint>Scales the beat&apos;s literal times, durations and its hold. Computed times and helper calls are left alone.</Hint>
      </Section>
      <Section title="Speaker Notes">
        <NotesEditor refId={ref} notes={cur.beat.notes ?? ''} />
      </Section>
      <Section title="Visibility">
        <Switch label="Backup beat" id="backup" on={cur.beat.backup === true}
          onChange={(on) => applyEdit({ op: 'setBeat', args: { ref, props: { backup: on ? true : null } } })} />
        <Switch label="Private (whole chapter)" id="private" on={cur.chapter.private === true}
          onChange={(on) => applyEdit({ op: 'setChapter', args: { chapter: cur.chapter.id, props: { private: on ? true : null } } })} />
      </Section>
    </div>
  );
}

function Nudge({ refId, value, d }: { refId: string; value: number; d: number }) {
  return (
    <button type="button" className="small" data-id={`inspector.hold${nudgeLabel(d)}`}
      onClick={() => applyEdit({ op: 'setHold', args: { ref: refId, hold: InspectorFormat.nudged(value, d) } })}>{nudgeLabel(d)}</button>
  );
}

export function ChapterInspector() {
  const { s, cur } = useCurrent();
  const ch = cur?.chapter;
  if (!ch) {
    return (
      <EmptyHint title="No chapter here">
        {s.editing.canEdit ? 'Move the canvas to a hold to edit its chapter.' : 'Editing needs a beat-format talk (talk.json).'}
      </EmptyHint>
    );
  }
  const set = (props: { label?: string; dark?: true | null; private?: true | null }) => applyEdit({ op: 'setChapter', args: { chapter: ch.id, props } });
  return (
    <div className="insp-stack">
      <Section title="Chapter" detail={ch.id}>
        <TextCommitField title="Label" value={ch.label} id="chapter-label" onCommit={(v) => set({ label: v })} />
      </Section>
      <Section title="Appearance">
        <Switch label="Dark passage" id="dark" on={ch.dark === true} onChange={(on) => set({ dark: on ? true : null })} />
        <Switch label="Private (left out of the public build)" id="chapter-private" on={ch.private === true} onChange={(on) => set({ private: on ? true : null })} />
      </Section>
      <Section title="Info">
        {ch.scene !== undefined && <Row label="Scene"><code className="insp-code">{ch.scene}</code></Row>}
        <Row label="Beats"><span className="insp-num">{ch.beats.length}</span></Row>
      </Section>
    </div>
  );
}
