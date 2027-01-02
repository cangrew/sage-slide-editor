// One row of the Animation pane (Direct Building B6.4, B6.5): the kind icon, the step's label and
// target, its timeline bar, and up, down, remove and Play-from. A literal JS row edits inline
// through CueRow (E5.5); any other JS row is read-only: it shows why it is locked and offers Ask
// Claude instead.
import type { AnimationRow as Row, JsRow } from '@sage/app-core/animation-model';
import type { Command } from '../../../shared/commands.ts';
import { rightTabRequests } from '../App.tsx';
import { send } from '../store.ts';
import { CueRow } from '../thumbs/CueRow.tsx';
import { askClaude, lockReason, rowView, type BarGeometry, type RowActions } from './animations-view.ts';

interface Props { row: Row; bar?: BarGeometry | undefined; actions: RowActions | null; canEdit: boolean }

function Action({ cmds, label, glyph, disabled }: { cmds: readonly Command[] | null; label: string; glyph: string; disabled: boolean }) {
  return (
    <button type="button" className="anim-action" aria-label={label} title={label} disabled={disabled || !cmds?.length}
      onClick={() => cmds?.forEach(send)}>{glyph}</button>
  );
}

/** Ask Claude shares the right pane with this one, so it also brings the Claude tab forward. */
function askAbout(row: JsRow) {
  send(askClaude(row));
  rightTabRequests.dispatchEvent(new CustomEvent('show', { detail: 'claude' }));
}

/** A JS row CueRow edits: unlocked, with the cue key its edits address. */
export const isInlineCue = (row: Row): row is JsRow => row.origin === 'js' && row.lock === null && row.cue.key !== undefined;

/** The pane's default renderJsCue: an inline editor for the row's cue. */
export const renderCueRow = (row: JsRow) => <CueRow cue={row.cue} asListItem={false} />;

/** The row's timeline column: its bar when the beat's timeline places it. */
export function AnimTrack({ bar }: { bar?: BarGeometry | undefined }) {
  return (
    <span className="anim-track">
      {bar && <span className={`anim-bar${bar.exact ? '' : ' approx'}`} style={{ left: `${bar.left}%`, width: `${bar.width}%` }} />}
    </span>
  );
}

export function AnimationRow({ row, bar, actions, canEdit }: Props) {
  const v = rowView(row);
  const one = (c: Command | null) => (c ? [c] : null);
  return (
    <li className={`anim-row${v.locked ? ' locked' : ''}`} data-id={`animations.${v.key}`}>
      <span className={`anim-icon anim-icon-${v.icon}`} aria-label={v.icon} title={v.icon}>{v.glyph}</span>
      <span className="anim-label">{v.label}</span>
      <span className="anim-detail">{v.detail}</span>
      <AnimTrack bar={bar} />
      {actions && (
        <span className="anim-actions">
          <Action cmds={one(actions.up)} label="Move Earlier" glyph="▲" disabled={!canEdit} />
          <Action cmds={one(actions.down)} label="Move Later" glyph="▼" disabled={!canEdit} />
          <Action cmds={actions.play} label="Play From Here" glyph="▶" disabled={false} />
          <Action cmds={[actions.remove]} label="Remove" glyph="✕" disabled={!canEdit} />
        </span>
      )}
      {row.origin === 'js' && (
        <span className="anim-lock">
          <span className="anim-lock-reason">{lockReason(row)}</span>
          <button type="button" className="anim-ask" onClick={() => askAbout(row)}>Ask Claude</button>
        </span>
      )}
    </li>
  );
}
