// Small inline icons (the Mac's SF Symbols), drawn with currentColor.
import type { ReactNode } from 'react';

function Icon({ children, size = 14, title }: { children: ReactNode; size?: number; title?: string }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined}>
      {title && <title>{title}</title>}
      {children}
    </svg>
  );
}

export const PrevIcon = () => <Icon><rect x="2" y="3" width="2" height="10" /><path d="M14 3v10L5 8z" /></Icon>;
export const PlayIcon = () => <Icon><path d="M4 2.5v11L13.5 8z" /></Icon>;
export const SkipIcon = () => <Icon><path d="M2 3v10l9-5z" /><rect x="12" y="3" width="2" height="10" /></Icon>;
export const PauseIcon = () => <Icon><rect x="3.5" y="3" width="3" height="10" /><rect x="9.5" y="3" width="3" height="10" /></Icon>;
export const ForwardIcon = () => <Icon><path d="M1.5 3v10L8 8z" /><path d="M8 3v10l6.5-5z" /></Icon>;
export const MoonIcon = () => <Icon size={12}><path d="M10.5 1.5a6.5 6.5 0 1 0 4 11.2A5.5 5.5 0 0 1 10.5 1.5z" /></Icon>;
export const TrayIcon = () => <Icon size={12}><path d="M2 9h3.5l1 2h3l1-2H14v4.5H2z" /><rect x="3" y="2.5" width="10" height="1.5" /><rect x="3" y="5.5" width="10" height="1.5" /></Icon>;
export const ChevronIcon = ({ open }: { open: boolean }) => (
  <Icon size={10}><path d={open ? 'M3 5.5h10L8 11z' : 'M5.5 3v10L11 8z'} /></Icon>
);
export const WarnIcon = () => <Icon size={12}><path d="M8 1.5 15 14H1zM7.25 6v4h1.5V6zm0 5.25v1.5h1.5v-1.5z" /></Icon>;

// Arrange icons, drawn for the horizontal case as [x, y, w, h] bars; the vertical ones transpose them.
type Bars = readonly (readonly [number, number, number, number])[];
const BarsIcon = ({ bars, vertical }: { bars: Bars; vertical: boolean }) => (
  <Icon>{bars.map(([x, y, w, h], i) => (vertical ? <rect key={i} x={y} y={x} width={h} height={w} /> : <rect key={i} x={x} y={y} width={w} height={h} />))}</Icon>
);
const ALIGN_BARS: Record<'start' | 'centre' | 'end', Bars> = {
  start: [[1, 1, 1.5, 14], [4, 3.5, 10, 3.5], [4, 9, 6, 3.5]],
  centre: [[7.25, 1, 1.5, 14], [2, 3.5, 12, 3.5], [4, 9, 8, 3.5]],
  end: [[13.5, 1, 1.5, 14], [2, 3.5, 10, 3.5], [6, 9, 6, 3.5]],
};
const ALIGN_SHAPES = {
  left: ['start', false], center: ['centre', false], right: ['end', false],
  top: ['start', true], middle: ['centre', true], bottom: ['end', true],
} as const;
export const AlignIcon = ({ edge }: { edge: keyof typeof ALIGN_SHAPES }) => {
  const [bars, vertical] = ALIGN_SHAPES[edge];
  return <BarsIcon bars={ALIGN_BARS[bars]} vertical={vertical} />;
};
export const DistributeIcon = ({ axis }: { axis: 'horizontal' | 'vertical' }) => (
  <BarsIcon bars={[[1, 1, 1.5, 14], [6, 4, 4, 8], [13.5, 1, 1.5, 14]]} vertical={axis === 'vertical'} />
);
const MATCH_BARS: Record<'width' | 'height' | 'size', Bars> = {
  width: [[2, 2, 12, 4], [2, 9, 12, 5]],
  height: [[2, 2, 4, 12], [8, 2, 6, 12]],
  size: [[1.5, 4, 6, 6], [8.5, 4, 6, 6]],
};
export const MatchIcon = ({ dimension }: { dimension: keyof typeof MATCH_BARS }) => <BarsIcon bars={MATCH_BARS[dimension]} vertical={false} />;
// Group: two objects inside the wrapper's corner marks. Ungroup: the same two objects, apart and unframed.
const CORNERS = 'M1 1h4v1.5H2.5V5H1zM11 1h4v4h-1.5V2.5H11zM1 11h1.5v2.5H5V15H1zM13.5 11H15v4h-4v-1.5h2.5z';
export const GroupIcon = () => <Icon><path d={CORNERS} /><rect x="4" y="4" width="4.5" height="4.5" /><rect x="7.5" y="7.5" width="4.5" height="4.5" /></Icon>;
export const UngroupIcon = () => <Icon><rect x="1.5" y="1.5" width="6" height="6" /><rect x="8.5" y="8.5" width="6" height="6" /></Icon>;
