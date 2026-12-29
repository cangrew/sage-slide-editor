// Small line icons for the Claude pane and the Materials tab (stand-ins for the Mac's SF Symbols).
import type { IconName } from './pane-text.ts';

const PATHS: Readonly<Record<IconName, string>> = {
  doc: 'M4 1.5h5l3 3v10H4z M9 1.5v3h3 M6 8h4 M6 10.5h4',
  pencil: 'M2.5 13.5l1-3.5 7.5-7.5 2.5 2.5-7.5 7.5z M9.5 4l2.5 2.5',
  terminal: 'M1.5 2.5h13v11h-13z M4 6l2.5 2L4 10 M8 10.5h4',
  search: 'M7 2.5a4.5 4.5 0 1 1 0 9a4.5 4.5 0 1 1 0-9z M10.3 10.3l3.7 3.7',
  book: 'M2 3c2-1 4-1 6 .5c2-1.5 4-1.5 6-.5v10c-2-1-4-1-6 .5c-2-1.5-4-1.5-6-.5z M8 3.5v10',
  globe: 'M8 1.5a6.5 6.5 0 1 1 0 13a6.5 6.5 0 1 1 0-13z M1.5 8h13 M8 1.5c-2.5 3-2.5 10 0 13 M8 1.5c2.5 3 2.5 10 0 13',
  photo: 'M1.5 3h13v10h-13z M1.5 11l4-4 3 3 2-2 4 4 M10.5 5.5h.5',
  arrow: 'M8 1.5a6.5 6.5 0 1 1 0 13a6.5 6.5 0 1 1 0-13z M5 8h6 M8.5 5.5L11 8l-2.5 2.5',
  list: 'M6 4h8 M6 8h8 M6 12h8 M2 3.5h1.5v1.5 M2 7.5h1.5v1.5 M2 11.5h1.5v1.5',
  scope: 'M8 2a6 6 0 1 1 0 12a6 6 0 1 1 0-12z M8 0.5v3 M8 12.5v3 M0.5 8h3 M12.5 8h3',
  books: 'M2 2h3v12H2z M6 2h3v12H6z M10 3l3-.8 2.5 11.5-3 .8z',
  plus: 'M2 4h9v9H2z M5 1.5h9v9 M6.5 6v5 M4 8.5h5',
  bubble: 'M2 2.5h12v8H7l-3.5 3v-3H2z M5 6.5h6',
  wrench: 'M10.5 1.5a3.5 3.5 0 0 0-3 5L2 12l2 2 5.5-5.5a3.5 3.5 0 0 0 5-3l-2 2-2-2 2-2a3.5 3.5 0 0 0-2-1z',
  folder: 'M1.5 3.5h5l1.5 1.5h6.5v8.5h-13z',
  pdf: 'M4 1.5h5l3 3v10H4z M9 1.5v3h3 M5.5 12c1-2.5 2-5 2.5-6.5c.5 2 1.5 3.5 3 4.5c-2 0-4 .7-5.5 2z',
  code: 'M4 1.5h5l3 3v10H4z M9 1.5v3h3 M7 8l-1.5 1.5L7 11 M9 8l1.5 1.5L9 11',
  table: 'M1.5 2.5h13v11h-13z M1.5 6h13 M1.5 9.5h13 M6 2.5v11',
  archive: 'M2 2.5h12v3H2z M3 5.5h10v8H3z M6.5 8h3',
  film: 'M1.5 3h13v10h-13z M4 3v10 M12 3v10 M1.5 6h2.5 M1.5 10h2.5 M12 6h2.5 M12 10h2.5',
  paperclip: 'M10.5 4.5l-5 5a1.4 1.4 0 0 0 2 2l5.5-5.5a2.8 2.8 0 0 0-4-4L3.5 7.5a4.2 4.2 0 0 0 6 6l4-4',
  pin: 'M6 1.5h4l-.5 4 2.5 2.5H4l2.5-2.5z M8 8v6.5',
  stop: 'M8 1a7 7 0 1 1 0 14a7 7 0 1 1 0-14z M5.5 5.5h5v5h-5z',
  send: 'M8 1a7 7 0 1 1 0 14a7 7 0 1 1 0-14z M8 11.5v-7 M5 7.5l3-3 3 3',
  check: 'M2.5 8.5l3.5 3.5 7.5-8',
  cross: 'M3.5 3.5l9 9 M12.5 3.5l-9 9',
  hand: 'M5 8V3.5a1 1 0 0 1 2 0V7 M7 7V2.5a1 1 0 0 1 2 0V7 M9 7V3a1 1 0 0 1 2 0v4.5 M11 7.5V5a1 1 0 0 1 2 0v4.5c0 3-2 5-4.5 5S4.5 13 3 10.5L2 8.5a1 1 0 0 1 1.7-1L5 9',
  chevron: 'M6 3.5L10.5 8 6 12.5',
  warning: 'M8 1.5l7 12.5H1z M8 6v4 M8 11.8v.4',
  cpu: 'M4 4h8v8H4z M6.5 6.5h3v3h-3z M6 1.5V4 M10 1.5V4 M6 12v2.5 M10 12v2.5 M1.5 6H4 M1.5 10H4 M12 6h2.5 M12 10h2.5',
  gauge: 'M2 11.5a6 6 0 1 1 12 0 M8 11.5l-2.5-3.5',
  more: 'M8 1a7 7 0 1 1 0 14a7 7 0 1 1 0-14z M4.8 8h.4 M7.8 8h.4 M10.8 8h.4',
};

export function Icon({ name, size = 14, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg className={`icon${className ? ` ${className}` : ''}`} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true"
      fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name]} />
    </svg>
  );
}
