// One navigator row (HoldRow in NavigatorView.swift): a 16:9 thumbnail (a stale one dimmed with
// a spinner until it is replaced), the hold's number or B, its label, a dot when it was changed
// (purple for Claude's turn under review, orange for outside the app), and its time.
// A row asks for its thumbnail whenever it scrolls into view.
import { useEffect, useRef, type MouseEvent } from 'react';
import { formatClock } from '@sage/app-core/transport';
import type { Hold } from '@sage/app-core/talk-folder';
import type { BeatChange } from './inspector-model.ts';
import { thumbKey } from '../../../shared/state/thumbs.ts';
import { send, useAppState } from '../store.ts';

const CHANGE_TITLES: Record<BeatChange, string> = { claude: 'Changed by Claude', other: 'Changed outside the app' };

export const holdRowId = (index: number): string => `hold-row-${index}`;

interface Props { hold: Hold; dark: boolean; selected: boolean; changed: BeatChange | undefined }

export function HoldRow({ hold, dark, selected, changed }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const img = useAppState().thumbs.images[thumbKey(hold.at)];
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) send({ type: 'thumbs.request', index: hold.index });
    });
    io.observe(el);
    return () => io.disconnect();
  }, [hold.index, hold.at]);
  const menu = (e: MouseEvent) => { e.preventDefault(); send({ type: 'thumbs.beatMenu', index: hold.index }); };
  const fresh = img?.fresh === true;
  return (
    <div ref={ref} id={holdRowId(hold.index)} className={`hold-row${selected ? ' selected' : ''}${dark ? ' dark' : ''}`}
      role="option" aria-selected={selected} aria-label={`Hold ${hold.index}, ${hold.label}`}
      onClick={() => send({ type: 'hold.select', index: hold.index })} onContextMenu={menu}>
      <div className={`thumb${dark ? ' dark' : ''}`}>
        {img && <img src={img.url} alt="" draggable={false} style={{ opacity: fresh ? 1 : 0.55 }} />}
        {!fresh && <span className="spinner" aria-hidden />}
      </div>
      <div className="hold-line">
        <span className="hold-index">{hold.backup ? 'B' : hold.index}</span>
        <span className="hold-label">{hold.label === '' ? 'Untitled' : hold.label}</span>
        {changed && <span className={`changed-dot ${changed}`} title={CHANGE_TITLES[changed]} aria-label={CHANGE_TITLES[changed]} />}
        <span className="hold-time">{formatClock(hold.at)}</span>
      </div>
    </div>
  );
}
