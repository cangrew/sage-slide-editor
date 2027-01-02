// One row of the Animation pane (Direct Building B6.4): the kind icon, the step's label and its
// target. Row actions and timeline bars come with B6.5.
import type { AnimationRow as Row } from '@sage/app-core/animation-model';
import { rowView } from './animations-view.ts';

export function AnimationRow({ row }: { row: Row }) {
  const v = rowView(row);
  return (
    <li className={`anim-row${v.locked ? ' locked' : ''}`} data-id={`animations.${v.key}`}>
      <span className={`anim-icon anim-icon-${v.icon}`} aria-label={v.icon} title={v.icon}>{v.glyph}</span>
      <span className="anim-label">{v.label}</span>
      <span className="anim-detail">{v.detail}</span>
    </li>
  );
}
