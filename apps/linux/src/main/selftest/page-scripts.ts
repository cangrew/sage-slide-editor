// Function bodies the self-test runs in the canvas film (SelfTestEditing.swift), unchanged
// except that "no snapping" is Ctrl on Linux, where the Mac held Command.

/** A press (and, with dx/dy, a drag) on the element `q`, as pointer events in the page. */
export const POINTER_JS = `
const el = document.querySelector(q);
const r = el.getBoundingClientRect();
const k = document.querySelector('.stage').getBoundingClientRect().width / 1920;
const x = r.left + Math.min(20, r.width / 2), y = r.top + Math.min(r.height / 2, 16 * k);
const target = document.elementFromPoint(x, y) || el;
const ev = (type, cx, cy) => new PointerEvent(type, { clientX: cx, clientY: cy, button: 0, buttons: type === 'pointerup' ? 0 : 1,
  bubbles: true, cancelable: true, ctrlKey: nosnap, pointerId: 1, isPrimary: true });
target.dispatchEvent(ev('pointerdown', x, y));
for (let i = 1; i <= 4 && (dx || dy); i++) target.dispatchEvent(ev('pointermove', x + dx * k * i / 4, y + dy * k * i / 4));
target.dispatchEvent(ev('pointerup', x + dx * k, y + dy * k));
return true;`;

/** Replaces the text of the element `q` being edited, as typing would (select all, insert). */
export const REPLACE_JS = `
const el = document.querySelector(q);
const s = getSelection(); const range = document.createRange(); range.selectNodeContents(el); s.removeAllRanges(); s.addRange(range);
if (!document.execCommand('insertText', false, text)) el.textContent = text;
return true;`;

/** Selects [start, end) of #id's first text node. */
export const RANGE_JS = `
const t = document.getElementById(id).firstChild;
const r = document.createRange(); r.setStart(t, start); r.setEnd(t, end);
getSelection().removeAllRanges(); getSelection().addRange(r);
return true;`;

export const KEY_JS = `(document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); return true;`;

export const OVERLAY_ON_JS = `return !!(window.SageCanvas && SageCanvas.on && document.querySelector('.sage-canvas-overlay'));`;

export const OVERLAY_STATE_JS = `const o = document.querySelector('.sage-canvas-overlay'); if (!window.SageCanvas || !SageCanvas.on || !o) return 'off';
return SageCanvas.suspended && o.style.display === 'none' ? 'suspended' : !SageCanvas.suspended && o.style.display !== 'none' ? 'shown' : 'mixed';`;

/**
 * At the user point (ux, uy) of the svg `q`: a double-click (dbl), or a press dragged by
 * (dx, dy) stage px with no snapping. A drawing part is picked by where it paints, not its box.
 */
export const SVG_POINTER_JS = `
const svg = document.querySelector(q);
const p = new DOMPoint(ux, uy).matrixTransform(svg.getScreenCTM());
const k = document.querySelector('.stage').getBoundingClientRect().width / 1920;
const target = document.elementFromPoint(p.x, p.y) || svg;
const init = (cx, cy, buttons) => ({ clientX: cx, clientY: cy, button: 0, buttons, bubbles: true, cancelable: true, ctrlKey: true, pointerId: 1, isPrimary: true });
if (dbl) return target.dispatchEvent(new MouseEvent('dblclick', { ...init(p.x, p.y, 0), detail: 2 })) || true;
target.dispatchEvent(new PointerEvent('pointerdown', init(p.x, p.y, 1)));
for (let i = 1; i <= 4; i++) target.dispatchEvent(new PointerEvent('pointermove', init(p.x + dx * k * i / 4, p.y + dy * k * i / 4, 1)));
target.dispatchEvent(new PointerEvent('pointerup', init(p.x + dx * k, p.y + dy * k, 0)));
return true;`;
