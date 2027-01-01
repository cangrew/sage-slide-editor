// The Animation pane (Direct Building B6): a placeholder until the build list and gallery land.
import { useAppState } from '../store.ts';

export function AnimationPane() {
  const a = useAppState().animations;
  return (
    <div className="placeholder animation-pane">{a.status ?? 'Animations for the selected element appear here.'}</div>
  );
}
