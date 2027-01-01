// The Fill & Border model (theme tokens, setStyle mapping, the opacity rule) and the
// controller's talk.element fetch on selection.
import { describe, expect, it } from 'vitest';
import type { ElementBuild, ElementResult } from '@sage/app-core/build-protocol';
import type { CanvasObject } from '@sage/app-core/inspector-canvas';
import {
  THEME_TOKENS, fillBorderFromPaint, fillBorderFromStyle, fillBorderOp, fillBorderStyle, inlineFillToken, opacityAllowed, tokenOf, withVisibleBorder,
} from '../src/renderer/src/thumbs/inspector-model.ts';
import { initialState, type AppState } from '../src/shared/state.ts';
import { Store } from '../src/main/state/store.ts';
import { BuildController } from '../src/main/build/controller.ts';
import { SidecarError } from '@sage/app-core/sidecar-client';
import { ErrorCode } from '@sage/app-core/sidecar-protocol';

const build = (sel: string, effect = 'in'): ElementBuild => ({ beat: 'ch.b', index: 0, step: { sel, effect } });

describe('theme tokens', () => {
  it('lists the talk.css colour tokens in order', () => {
    // Act
    const names = THEME_TOKENS.map((t) => t.name);
    // Assert
    expect(names).toStrictEqual(['--panel', '--bg', '--ink', '--ink-2', '--ink-3', '--line', '--a1', '--a2', '--a3']);
    expect(THEME_TOKENS[6]!.value).toBe('var(--a1)');
  });

  it('finds the token a value names', () => {
    // Act and Assert
    expect(tokenOf('var(--a2)')?.name).toBe('--a2');
    expect(tokenOf(' var( --ink-3 ) ')?.name).toBe('--ink-3');
    expect(tokenOf('var(--android)')).toBeUndefined();
    expect(tokenOf('#0a84ff')).toBeUndefined();
  });
});

describe('fill and border values', () => {
  it('maps a change to setStyle args', () => {
    // Act
    const style = fillBorderStyle({ fill: 'var(--a1)', borderWidth: 2, borderStyle: 'dashed', borderColor: '#ff0000', radius: 12, opacity: 0.5 });
    // Assert
    expect(style).toStrictEqual({
      background: 'var(--a1)', borderWidth: 2, borderStyle: 'dashed', borderColor: '#ff0000', borderRadius: 12, opacity: 0.5,
    });
  });

  it('maps only the keys that changed, and null clears one', () => {
    // Act and Assert
    expect(fillBorderStyle({ radius: 4 })).toStrictEqual({ borderRadius: 4 });
    expect(fillBorderStyle({ fill: null })).toStrictEqual({ background: null });
  });

  it('reads setStyle args back', () => {
    // Act
    const values = fillBorderFromStyle({ background: 'var(--a3)', borderRadius: 8, opacity: 1, color: '#000' });
    // Assert
    expect(values).toStrictEqual({ fill: 'var(--a3)', radius: 8, opacity: 1 });
    expect(fillBorderStyle(values)).toStrictEqual({ background: 'var(--a3)', borderRadius: 8, opacity: 1 });
  });

  it('drops setStyle args of the wrong type', () => {
    // Act
    const values = fillBorderFromStyle({ background: 3, borderStyle: 'groove', borderRadius: '8', borderWidth: null, opacity: 0.5 });
    // Assert
    expect(values).toStrictEqual({ borderWidth: null, opacity: 0.5 });
  });

  it('reads the canvas paint, with an unknown border style as none', () => {
    // Act
    const values = fillBorderFromPaint({ fill: '#ffffff', borderWidth: 1, borderStyle: 'groove', borderColor: '#000000', radius: null, opacity: 0.8 });
    // Assert
    expect(values).toStrictEqual({ fill: '#ffffff', borderWidth: 1, borderStyle: 'none', borderColor: '#000000', radius: null, opacity: 0.8 });
  });
});

describe('fillBorderOp', () => {
  it('styles one element with one setStyle', () => {
    // Act
    const op = fillBorderOp(['a'], { fill: 'var(--a1)' });
    // Assert
    expect(op).toStrictEqual({ op: 'setStyle', args: { id: 'a', style: { background: 'var(--a1)' } } });
  });

  it('styles several elements as one titled undo step', () => {
    // Act
    const op = fillBorderOp(['a', 'b'], { radius: 4 });
    // Assert
    expect(op).toStrictEqual({ op: 'batch', args: { title: 'Corner Radius', ops: [
      { op: 'setStyle', args: { id: 'a', style: { borderRadius: 4 } } },
      { op: 'setStyle', args: { id: 'b', style: { borderRadius: 4 } } },
    ] } });
  });

  it('has nothing to do without ids', () => {
    // Act, Assert
    expect(fillBorderOp([], { opacity: 0.5 })).toBeUndefined();
  });
});

describe('inlineFillToken', () => {
  it('reads the token from the element\'s own inline background', () => {
    // Act, Assert
    expect(inlineFillToken('<div id="x" style="left: 4px; background: var(--a1)"><p style="background: var(--a2)"></p></div>')?.name).toBe('--a1');
    expect(inlineFillToken("<div style='background-color:var(--ink)'>")?.name).toBe('--ink');
  });

  it('has no token for a literal colour, no style or a child\'s style', () => {
    // Act, Assert
    expect(inlineFillToken('<div style="background: #3b82f6">')).toBeUndefined();
    expect(inlineFillToken('<div><p style="background: var(--a1)"></p></div>')).toBeUndefined();
    expect(inlineFillToken('<div data-style="background: var(--a1)">')).toBeUndefined();
  });
});

describe('withVisibleBorder', () => {
  const none = { fill: null, borderWidth: 0, borderStyle: 'none', borderColor: null, radius: 0, opacity: 1 } as const;

  it('adds a solid style when a width or colour is set on a borderless element', () => {
    // Act, Assert
    expect(withVisibleBorder(none, { borderWidth: 2 })).toStrictEqual({ borderWidth: 2, borderStyle: 'solid' });
    expect(withVisibleBorder(none, { borderColor: '#ff0000' })).toStrictEqual({ borderColor: '#ff0000', borderStyle: 'solid' });
  });

  it('leaves a zero width or an existing style alone', () => {
    // Act, Assert
    expect(withVisibleBorder(none, { borderWidth: 0 })).toStrictEqual({ borderWidth: 0 });
    expect(withVisibleBorder({ ...none, borderStyle: 'dashed' }, { borderWidth: 2 })).toStrictEqual({ borderWidth: 2 });
  });
});

describe('opacityAllowed', () => {
  const info = (html: string) => ({ id: 'c5-eye', html });

  it('refuses an element with data-a and no entrance of its own', () => {
    // Arrange: a build on a descendant does not reveal the element itself.
    const el = info('<div id="c5-eye" data-a style="left:1px">Hi</div>');
    // Act and Assert
    expect(opacityAllowed(el, [])).toBe(false);
    expect(opacityAllowed(el, [build('#c5-eye .w')])).toBe(false);
    expect(opacityAllowed(el, [build('#c5-eye', 'out')])).toBe(false);
  });

  it('allows an element with data-a and an entrance', () => {
    // Act and Assert
    expect(opacityAllowed(info('<div id="c5-eye" data-a>Hi</div>'), [build('#c5-eye')])).toBe(true);
    expect(opacityAllowed(info('<div data-a="" id="c5-eye">Hi</div>'), [build('#x, #c5-eye', 'show')])).toBe(true);
    expect(opacityAllowed(info('<p id="c5-eye" data-a>Hi</p>'), [build('#c5-eye', 'words')])).toBe(true);
  });

  it('allows an element without data-a', () => {
    // Act and Assert
    expect(opacityAllowed(info('<div id="c5-eye" data-align="x">Hi <span data-a>w</span></div>'), [])).toBe(true);
    expect(opacityAllowed(info('<div id="c5-eye" title="see data-a">Hi</div>'), [])).toBe(true);
  });

  it('finds data-a after a quoted value holding ">", and in any case', () => {
    // Act and Assert
    expect(opacityAllowed(info('<div id="c5-eye" title="1 > 0" data-a>Hi</div>'), [])).toBe(false);
    expect(opacityAllowed(info("<div title='a>b' data-a id=\"c5-eye\">Hi</div>"), [])).toBe(false);
    expect(opacityAllowed(info('<div id="c5-eye" DATA-A>Hi</div>'), [])).toBe(false);
    expect(opacityAllowed(info('<div id="c5-eye" Data-A="">Hi</div>'), [])).toBe(false);
  });
});

describe('BuildController element fetch', () => {
  const result = (id: string): ElementResult => ({ scene: 'scenes/a.html', root: 'c5', html: `<div id="${id}"></div>`, ids: [id], made: null, builds: [] });
  const selected = (id: string) => ({ id } as CanvasObject);

  function setup() {
    const store = new Store<AppState>(initialState);
    const pending = new Map<string, (r: ElementResult) => void>();
    const element = (id: string) => new Promise<ElementResult>((resolve) => { pending.set(id, resolve); });
    const ctl = new BuildController({ store, editable: () => true, element });
    return { store, pending, ctl };
  }

  it('stores the selected element', async () => {
    // Arrange
    const { store, pending, ctl } = setup();
    store.patch('editing', { selection: selected('a') });
    // Act
    const done = ctl.loadElement('a');
    pending.get('a')!(result('a'));
    await done;
    // Assert
    expect(store.state.editing.element?.ids).toStrictEqual(['a']);
  });

  it('drops a fetch that a newer selection overtook', async () => {
    // Arrange
    const { store, pending, ctl } = setup();
    store.patch('editing', { selection: selected('a') });
    const first = ctl.loadElement('a');
    store.patch('editing', { selection: selected('b') });
    const second = ctl.loadElement('b');
    // Act: the newer answer arrives first, the older one after it.
    pending.get('b')!(result('b'));
    await second;
    pending.get('a')!(result('a'));
    await first;
    // Assert
    expect(store.state.editing.element?.ids).toStrictEqual(['b']);
  });

  it('logs an unexpected failure but not a missing element', async () => {
    // Arrange
    const store = new Store<AppState>(initialState);
    const logged: string[] = [];
    const failures: Record<string, Error> = {
      gone: new SidecarError({ kind: 'remote', error: { code: ErrorCode.editFailed, message: 'no element gone' } }),
      drift: new Error('result.ids: expected an array'),
    };
    const element = (id: string) => Promise.reject(failures[id]!);
    const ctl = new BuildController({ store, editable: () => true, element, log: (t) => logged.push(t) });
    // Act
    store.patch('editing', { selection: selected('gone') });
    await ctl.loadElement('gone');
    store.patch('editing', { selection: selected('drift') });
    await ctl.loadElement('drift');
    // Assert
    expect(store.state.editing.element).toBeNull();
    expect(logged).toStrictEqual(['build: talk.element drift failed: result.ids: expected an array']);
  });

  it('clears the element when the selection goes', async () => {
    // Arrange
    const { store, pending, ctl } = setup();
    store.patch('editing', { selection: selected('a') });
    const done = ctl.loadElement('a');
    pending.get('a')!(result('a'));
    await done;
    // Act
    store.patch('editing', { selection: null });
    await ctl.loadElement(null);
    // Assert
    expect(store.state.editing.element).toBeNull();
  });

  it('refetches when the document changes under the same selection', async () => {
    // Arrange
    const store = new Store<AppState>(initialState);
    const asked: string[] = [];
    const element = async (id: string) => { asked.push(id); return result(id); };
    const ctl = new BuildController({ store, editable: () => true, element });
    const stop = ctl.watchSelection();
    store.patch('editing', { selection: selected('a') });
    store.flush();
    // Act: a rebuild replaces the document; a playback tick does not.
    store.patch('playback', { t: 1 });
    store.flush();
    store.patch('document', { diagnostics: [] });
    store.flush();
    await Promise.resolve();
    stop();
    // Assert
    expect(asked).toStrictEqual(['a', 'a']);
    expect(store.state.editing.element?.ids).toStrictEqual(['a']);
  });
});
