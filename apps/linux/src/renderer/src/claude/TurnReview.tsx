// The review card after a turn that wrote talk files (ClaudePane.swift TurnReviewCard): what
// Claude changed, Accept, Revert all or one file, and the files a revert leaves alone.
import type { ReactNode } from 'react';
import { send } from '../store.ts';
import type { Hold } from '../../../shared/state.ts';
import type { LastTurnView } from '../../../shared/state/claude.ts';
import { Icon } from './Icon.tsx';
import { EXCLUDED_REASON_TEXT, lastComponent, turnFileNote, turnFileState, turnSummary } from './pane-text.ts';

/** Moves the canvas to the beat's hold, if the film has one. */
function seekBeat(holds: readonly Hold[], beat: string): void {
  const h = holds.find((x) => x.beat === beat);
  if (h) send({ type: 'hold.select', index: h.index });
}

function selectElement(holds: readonly Hold[], id: string, beat: string | undefined): void {
  if (beat !== undefined) seekBeat(holds, beat);
  send({ type: 'canvas.selectObject', id });
}

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <details className="turn-section">
      <summary>{`${title} (${count})`}</summary>
      <div className="turn-list">{children}</div>
    </details>
  );
}

function FileRow({ t, file }: { t: LastTurnView; file: string }) {
  const state = turnFileState(t, file);
  const note = turnFileNote(state);
  return (
    <div className={`turn-row ${state}`} title={file}>
      <Icon name={state === 'conflict' ? 'warning' : 'doc'} size={11} />
      <span className="turn-name">{lastComponent(file)}</span>
      {note !== undefined
        ? <span className="turn-note">{note}</span>
        : <button type="button" data-testid="claude.turnRevertFile"
            onClick={() => send({ type: 'claude.turnRevert', turn: t.turn, file })}>Revert</button>}
    </div>
  );
}

export function TurnReview({ t, holds }: { t: LastTurnView; holds: readonly Hold[] }) {
  return (
    <div className="turn-review" role="region" aria-label="Claude's changes" data-testid="claude.turnReview">
      <div className="turn-summary"><Icon name="pencil" size={13} /><span>{turnSummary(t)}</span></div>
      <Section title="Beats" count={t.beats.length}>
        {t.beats.map((b) => (
          <button key={b} type="button" className="turn-link" onClick={() => seekBeat(holds, b)}>{b}</button>
        ))}
      </Section>
      <Section title="Elements" count={t.elements.length}>
        {t.elements.map((e) => (
          <button key={e.id} type="button" className="turn-link" title={e.beat}
            onClick={() => selectElement(holds, e.id, e.beat)}>{e.made ?? e.id}</button>
        ))}
      </Section>
      <Section title="Files" count={t.files.length}>
        {t.files.map((f) => <FileRow key={f} t={t} file={f} />)}
      </Section>
      <Section title="Not revertable" count={t.excluded.length}>
        {t.excluded.map((x) => (
          <div key={x.file} className="turn-row" title={x.file}>
            <span className="turn-name">{lastComponent(x.file)}</span>
            <span className="turn-note">{EXCLUDED_REASON_TEXT[x.reason]}</span>
          </div>
        ))}
      </Section>
      <div className="perm-buttons">
        <button type="button" data-testid="claude.turnRevert"
          onClick={() => send({ type: 'claude.turnRevert', turn: t.turn })}>Revert</button>
        <span className="spacer" />
        <button type="button" className="primary" data-testid="claude.turnAccept"
          onClick={() => send({ type: 'claude.turnAccept', turn: t.turn })}>Accept</button>
      </div>
    </div>
  );
}
