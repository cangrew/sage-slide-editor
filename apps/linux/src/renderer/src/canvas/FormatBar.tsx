// The floating format bar (FormatBar.swift, placed like CanvasContainerView.place): above the
// object, centred and kept inside the canvas; below it when there is no room; else over its top.
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { CanvasRect } from '@sage/app-core/inspector-canvas';
import type { CommandOf } from '../../../shared/commands.ts';
import type { WebviewElement } from '../env.d.ts';
import { send, useAppState } from '../store.ts';
import { placeBar, stepFontSize } from './format-bar-layout.ts';

export function FormatBar({ rect, host }: { rect: CanvasRect; host: RefObject<WebviewElement | null> }) {
  const s = useAppState();
  const bar = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: -9999, y: -9999 });
  useLayoutEffect(() => {
    const b = bar.current, h = host.current;
    if (!b || !h) return;
    setPos(placeBar(rect, { w: b.offsetWidth, h: b.offsetHeight }, { w: h.offsetWidth, h: h.offsetHeight }));
  }, [rect.x, rect.y, rect.w, rect.h, host]);
  const sel = s.editing.selection;
  if (!sel) return null;
  const ts = s.editing.textState;
  const state = ts?.range && ts.id === sel.id ? ts : sel.text;
  const size = Math.round(sel.fontSize);
  const family = (sel.text?.family ?? '').split(',')[0]?.replace(/["']/g, '').trim() || 'Font';
  const f = (format: CommandOf<'canvas.format'>['format']) => send({ type: 'canvas.format', format });
  return (
    <div ref={bar} className="format-bar" style={{ left: pos.x, top: pos.y }} onMouseDown={(e) => e.preventDefault()}>
      <button type="button" className={state?.bold ? 'on' : ''} title="Bold (Ctrl+B)" onClick={() => f({ kind: 'bold' })}><b>B</b></button>
      <button type="button" className={state?.italic ? 'on' : ''} title="Italic (Ctrl+I)" onClick={() => f({ kind: 'italic' })}><i>I</i></button>
      <button type="button" className={state?.underline ? 'on' : ''} title="Underline (Ctrl+U)" onClick={() => f({ kind: 'underline' })}><u>U</u></button>
      <input type="color" title="Text colour" value={/^#[0-9a-f]{6}$/i.test(state?.color ?? '') ? state!.color : '#ffffff'}
        onChange={(e) => f({ kind: 'color', value: e.target.value })} />
      <span className="size">
        <button type="button" title="Smaller" onClick={() => f({ kind: 'fontSize', value: stepFontSize(size, false) })}>−</button>
        <span>{size}</span>
        <button type="button" title="Larger" onClick={() => f({ kind: 'fontSize', value: stepFontSize(size, true) })}>+</button>
      </span>
      {(['left', 'center', 'right'] as const).map((a) => (
        <button key={a} type="button" className={sel.text?.align === a ? 'on' : ''} title={`Align ${a}`} onClick={() => f({ kind: 'align', value: a })}>
          {a === 'left' ? '⯇' : a === 'center' ? '≡' : '⯈'}
        </button>
      ))}
      <button type="button" className="font" title="Choose a font" aria-label={`Font: ${family}`}
        onClick={() => send({ type: 'fonts.picker.open', owner: 'element' })}>{family}</button>
    </div>
  );
}
