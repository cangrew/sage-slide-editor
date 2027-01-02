// The review card after a turn that wrote talk files (ClaudePane.swift TurnReviewCard): what
// Claude changed, Accept, Revert all or one file, and the files a revert leaves alone.
import { useState, type ReactNode } from 'react';
import { send } from '../store.ts';
import type { Command } from '../../../shared/commands.ts';
import type { Hold } from '../../../shared/state.ts';
import type { LastTurnView } from '../../../shared/state/claude.ts';
import { Icon } from './Icon.tsx';
import {
  canRevertTurn, EXCLUDED_REASON_TEXT, lastComponent, turnElementLabel, turnFileAction, turnFileNote, turnFileState, turnSummary,
} from './pane-text.ts';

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

type Run = (cmd: Command) => void;

function FileRow({ t, file, run, disabled }: { t: LastTurnView; file: string; run: Run; disabled: boolean }) {
  const state = turnFileState(t, file);
  const note = turnFileNote(state);
  const action = turnFileAction(state);
  return (
    <div className={`turn-row ${state}`} title={file}>
      <Icon name={state === 'conflict' ? 'warning' : 'doc'} size={11} />
      <span className="turn-name">{lastComponent(file)}</span>
      {note !== undefined && <span className="turn-note">{note}</span>}
      {action !== undefined && <button type="button" data-testid="claude.turnRevertFile" disabled={disabled}
        onClick={() => run({ type: 'claude.turnRevert', turn: t.turn, file })}>{action}</button>}
    </div>
  );
}

/** `busy` while Claude runs: a revert then would land inside Claude's next turn. */
export function TurnReview({ t, holds, busy }: { t: LastTurnView; holds: readonly Hold[]; busy: boolean }) {
  const [pending, setPending] = useState(false);
  const disabled = busy || pending;
  const run: Run = (cmd) => {
    setPending(true);
    void window.sage.command(cmd).finally(() => setPending(false));
  };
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
            onClick={() => selectElement(holds, e.id, e.beat)}>{turnElementLabel(e)}</button>
        ))}
      </Section>
      <Section title="Files" count={t.files.length}>
        {t.files.map((f) => <FileRow key={f} t={t} file={f} run={run} disabled={disabled} />)}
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
        {canRevertTurn(t) && <button type="button" data-testid="claude.turnRevert" disabled={disabled}
          onClick={() => run({ type: 'claude.turnRevert', turn: t.turn })}>Revert</button>}
        <span className="spacer" />
        <button type="button" className="primary" data-testid="claude.turnAccept" disabled={disabled}
          onClick={() => run({ type: 'claude.turnAccept', turn: t.turn })}>Accept</button>
      </div>
    </div>
  );
}
