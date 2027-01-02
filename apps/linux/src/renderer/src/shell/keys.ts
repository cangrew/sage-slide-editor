// The window's keys outside text fields (the Mac app's Play menu shortcuts): →, ← and Return go
// to the canvas overlay first, then the film; Delete, Backspace and Escape go to the overlay
// only (this is Escape's single owner); Space plays to the next hold. Focus in a text
// field is reported so Ctrl+Z goes to the field.
import { send } from '../store.ts';
import { isCanvasKey } from '../../../shared/commands/canvas.ts';

const TEXT = 'input, textarea, select, [contenteditable="true"], [contenteditable=""]';
const isText = (t: EventTarget | null) => t instanceof Element && !!t.closest(TEXT);

export function installWindowKeys(): () => void {
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isText(e.target)) return;
    // A sheet, popover or permission card is open: its keys (the card's Esc denies) never drive the canvas.
    if (document.querySelector('[aria-modal="true"], [role="menu"], [role="alertdialog"]')) return;
    if (e.target instanceof Element && e.target.closest('webview')) return; // the film has its own keys
    if (isCanvasKey(e.key)) {
      if (e.key === 'Enter' && e.target instanceof HTMLButtonElement) return;
      e.preventDefault();
      send({ type: 'canvas.key', name: e.key, shift: e.shiftKey });
    } else if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      send({ type: 'film.next' });
    }
  };
  let focused = false;
  const focus = () => {
    const now = isText(document.activeElement);
    if (now !== focused) { focused = now; send({ type: 'ui.textFocus', focused: now }); }
  };
  window.addEventListener('keydown', key);
  document.addEventListener('focusin', focus);
  document.addEventListener('focusout', () => setTimeout(focus, 0));
  return () => {
    window.removeEventListener('keydown', key);
    document.removeEventListener('focusin', focus);
  };
}
