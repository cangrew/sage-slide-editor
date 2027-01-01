// One row of the Animation pane (Direct Building B6.4, B6.5): the kind icon, the step's label and
// target, its timeline bar, and up, down, remove and Play-from. A JS row is read-only: it shows
// why it is locked and offers Ask Claude instead.
import type { AnimationRow as Row } from '@sage/app-core/animation-model';
import type { Command } from '../../../shared/commands.ts';
import { send } from '../store.ts';
import { askClaude, lockReason, rowView, type BarGeometry, type RowActions } from './animations-view.ts';

interface Props { row: Row; bar?: BarGeometry | undefined; actions: RowActions | null; canEdit: boolean }

function Action({ cmds, label, glyph, disabled }: { cmds: readonly Command[] | null; label: string; glyph: string; disabled: boolean }) {
  return (
    <button type="button" className="anim-action" aria-label={label} title={label} disabled={disabled || !cmds?.length}
      onClick={() => cmds?.forEach(send)}>{glyph}</button>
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
      <span className="anim-track">
        {bar && <span className={`anim-bar${bar.exact ? '' : ' approx'}`} style={{ left: `${bar.left}%`, width: `${bar.width}%` }} />}
      </span>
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
          <button type="button" className="anim-ask" onClick={() => send(askClaude(row))}>Ask Claude</button>
        </span>
      )}
    </li>
  );
}
