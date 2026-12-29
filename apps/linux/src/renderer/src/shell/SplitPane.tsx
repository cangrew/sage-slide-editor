// Three columns with draggable dividers, clamped to the Mac app's widths.
import { useRef, type ReactNode, type PointerEvent } from 'react';

export const LEFT_RANGE = [200, 360] as const;
export const RIGHT_RANGE = [260, 480] as const;
const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, v));

interface Props {
  left: number; right: number;
  onLeft(w: number): void; onRight(w: number): void;
  leftPane: ReactNode; rightPane: ReactNode; children: ReactNode;
}

export function SplitPane({ left, right, onLeft, onRight, leftPane, rightPane, children }: Props) {
  return (
    <div className="split" style={{ gridTemplateColumns: `${left}px 4px minmax(560px, 1fr) 4px ${right}px` }}>
      {leftPane}
      <Divider onDrag={(dx) => onLeft(clamp(left + dx, LEFT_RANGE))} />
      {children}
      <Divider onDrag={(dx) => onRight(clamp(right - dx, RIGHT_RANGE))} />
      {rightPane}
    </div>
  );
}

function Divider({ onDrag }: { onDrag(dx: number): void }) {
  const start = useRef<number | null>(null);
  const down = (e: PointerEvent<HTMLDivElement>) => { start.current = e.clientX; e.currentTarget.setPointerCapture(e.pointerId); };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (start.current === null) return;
    onDrag(e.clientX - start.current);
    start.current = e.clientX;
  };
  const up = () => { start.current = null; };
  return <div className="divider" role="separator" aria-orientation="vertical" onPointerDown={down} onPointerMove={move} onPointerUp={up} />;
}
