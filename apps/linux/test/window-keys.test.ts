// The window's key forwarding (shell/keys.ts) on a minimal fake DOM: Delete, Backspace and
// Escape reach the canvas outside text fields, and never while a permission card is open.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sent = vi.hoisted(() => [] as unknown[]);
vi.mock('../src/renderer/src/store.ts', () => ({ send: (cmd: unknown) => { sent.push(cmd); } }));
// Imported by a variable path so the node typecheck does not pull in the renderer's window.sage.
const KEYS = '../src/renderer/src/shell/keys.ts';
const { installWindowKeys } = (await import(KEYS)) as { installWindowKeys: () => () => void };

class FakeElement {
  constructor(readonly tag: string) {}
  closest(sel: string): FakeElement | null { return sel.split(',').some((s) => s.trim() === this.tag) ? this : null; }
}
class FakeButton extends FakeElement {}

let keydown: ((e: unknown) => void) | undefined;
let open: string[] = [];

function press(key: string, target: FakeElement) {
  const e = { key, target, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; } };
  keydown?.(e);
  return e;
}

describe('installWindowKeys', () => {
  beforeEach(() => {
    sent.length = 0;
    open = [];
    vi.stubGlobal('Element', FakeElement);
    vi.stubGlobal('HTMLButtonElement', FakeButton);
    vi.stubGlobal('window', { addEventListener: (_: string, l: (e: unknown) => void) => { keydown = l; }, removeEventListener: () => {} });
    vi.stubGlobal('document', {
      activeElement: null, addEventListener: () => {}, removeEventListener: () => {},
      querySelector: (sel: string) => (open.some((o) => sel.includes(o)) ? {} : null),
    });
    installWindowKeys();
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each(['Escape', 'Backspace', 'Delete'])('forwards %s outside text fields', (key) => {
    // Act
    const e = press(key, new FakeElement('body'));
    // Assert
    expect(sent).toEqual([{ type: 'canvas.key', name: key, shift: false }]);
    expect(e.defaultPrevented).toBe(true);
  });

  it('leaves Backspace to a text field', () => {
    // Act
    const e = press('Backspace', new FakeElement('input'));
    // Assert
    expect(sent).toEqual([]);
    expect(e.defaultPrevented).toBe(false);
  });

  it('leaves Escape to an open permission card, whose Esc denies', () => {
    // Arrange
    open = ['[role="alertdialog"]'];
    // Act
    const e = press('Escape', new FakeButton('button'));
    // Assert
    expect(sent).toEqual([]);
    expect(e.defaultPrevented).toBe(false);
  });
});
