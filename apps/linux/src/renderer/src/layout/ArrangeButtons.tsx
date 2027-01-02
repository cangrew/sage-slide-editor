// The inspector's Arrange buttons: align (to the selection or the slide), distribute, match
// size, group and ungroup, the same layout.* commands as Format > Arrange, Group and Ungroup.
// Each is one undo step; a button is off until the selection suits it.
import type { ReactNode } from 'react';
import {
  ALIGN_EDGE_LABELS, ALIGN_EDGES, canGroup, canUngroup, inspectorArrangeCount, layoutCommand, minObjects,
  type AlignTarget, type DistributeAxis, type LayoutCommand, type MatchDimension,
} from '../../../shared/commands/layout.ts';
import { send, useAppState } from '../store.ts';
import { Row } from '../thumbs/inspector-controls.tsx';
import { AlignIcon, DistributeIcon, GroupIcon, MatchIcon, UngroupIcon } from '../thumbs/icons.tsx';

interface ArrangeButton { command: LayoutCommand; title: string; icon: ReactNode }

const alignButtons = (to: AlignTarget): ArrangeButton[] => ALIGN_EDGES.map((edge) => ({
  command: { kind: 'align', edge, to },
  title: `Align ${ALIGN_EDGE_LABELS[edge].toLowerCase()}${to === 'slide' ? ' to the slide' : ''}`,
  icon: <AlignIcon edge={edge} />,
}));
const distributeButtons: ArrangeButton[] = (['horizontal', 'vertical'] as const satisfies readonly DistributeAxis[]).map((axis) => ({
  command: { kind: 'distribute', axis }, title: `Distribute ${axis}ly`, icon: <DistributeIcon axis={axis} />,
}));
const MATCH_TITLES: Record<MatchDimension, string> = { width: 'Match width', height: 'Match height', size: 'Match width and height' };
const matchButtons: ArrangeButton[] = (['width', 'height', 'size'] as const).map((dimension) => ({
  command: { kind: 'match', dimension }, title: MATCH_TITLES[dimension], icon: <MatchIcon dimension={dimension} />,
}));

function ButtonRow({ label, buttons, count }: { label: string; buttons: readonly ArrangeButton[]; count: number }) {
  return (
    <Row label={label}>
      <span className="insp-toggles">
        {buttons.map((b) => (
          <button key={b.title} type="button" title={b.title} aria-label={b.title} disabled={count < minObjects(b.command)}
            onClick={() => send(layoutCommand(b.command))}>{b.icon}</button>
        ))}
      </span>
    </Row>
  );
}

/** Group wraps the set in one x-group div; Ungroup removes the one selected div. Each is off when the menu item is. */
function GroupRow() {
  const s = useAppState();
  const buttons = [
    { title: 'Group', type: 'layout.group', enabled: canGroup(s), icon: <GroupIcon /> },
    { title: 'Ungroup', type: 'layout.ungroup', enabled: canUngroup(s), icon: <UngroupIcon /> },
  ] as const;
  return (
    <Row label="Group">
      <span className="insp-toggles">
        {buttons.map((b) => (
          <button key={b.type} type="button" title={b.title} aria-label={b.title} disabled={!b.enabled}
            onClick={() => send({ type: b.type })}>{b.icon}</button>
        ))}
      </span>
    </Row>
  );
}

/** `movable` is how many selected objects can move; a set also gets align to itself, distribute and match.
 *  Every button, Group and Ungroup included, is off whenever Format > Arrange is (playing, or a member is an address). */
export function ArrangeButtons({ movable, multi }: { movable: number; multi: boolean }) {
  const count = inspectorArrangeCount(useAppState(), movable);
  if (!multi) return <><ButtonRow label="To slide" buttons={alignButtons('slide')} count={count} /><GroupRow /></>;
  return (
    <>
      <ButtonRow label="Align" buttons={alignButtons('selection')} count={count} />
      <ButtonRow label="To slide" buttons={alignButtons('slide')} count={count} />
      <ButtonRow label="Distribute" buttons={distributeButtons} count={count} />
      <ButtonRow label="Match" buttons={matchButtons} count={count} />
      <GroupRow />
    </>
  );
}
