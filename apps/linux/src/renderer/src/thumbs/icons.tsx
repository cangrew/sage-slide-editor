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
/** A padlock, its shackle open when `open`. */
export const LockIcon = ({ open }: { open: boolean }) => (
  <Icon size={12}><rect x="3" y="7" width="10" height="7.5" rx="1" /><path d={open ? 'M5 7V4.5a3 3 0 0 1 5.8-1.1l-1.4.6A1.5 1.5 0 0 0 6.5 4.5V7z' : 'M4.5 7V4.5a3.5 3.5 0 0 1 7 0V7H10V4.5a2 2 0 0 0-4 0V7z'} /></Icon>
);
