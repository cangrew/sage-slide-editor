// The Fill & Border model (theme tokens, setStyle mapping, the opacity rule) and the
// controller's talk.element fetch on selection.
import { describe, expect, it, vi } from 'vitest';
import type { ElementBuild, ElementResult } from '@sage/app-core/build-protocol';
import type { CanvasObject } from '@sage/app-core/inspector-canvas';
import {
  THEME_TOKENS, arrowColorCommit, arrowCurrent, arrowColorOp, arrowHeadOp, arrowValues, arrowWidthOp,
  fillBorderFromPaint, fillBorderFromStyle, fillBorderOp, fillBorderStyle, inlineFillToken, opacityAllowed,
  commitQueue, numberToCommit, tokenOf, withVisibleBorder,
} from '../src/renderer/src/thumbs/inspector-model.ts';
import { readArrow, template } from '../../../packages/core/src/primitives.ts';
import { initialState, type AppState } from '../src/shared/state.ts';
import { Store } from '../src/main/state/store.ts';
import { BuildController, type BuildControllerOptions } from '../src/main/build/controller.ts';
import { SidecarError } from '@sage/app-core/sidecar-client';
import { ErrorCode } from '@sage/app-core/sidecar-protocol';

/**
 * The hooks the element fetch never calls, as refusing stubs: later building steps add them to
 * BuildControllerOptions as required, and a spread is not checked for extra properties here.
 */
const unusedHooks = {
  compose: () => Promise.reject(new Error('unused')),
  composeInsert: () => Promise.reject(new Error('unused')),
  composeDuplicate: () => Promise.reject(new Error('unused')),
  clipboard: undefined as never,
  activeRoot: async () => null,
  stack: async () => null,
  chooseImage: async () => undefined,
  saveText: async () => {},
  selectAfterReload: () => () => {},
  apply: async () => undefined,
};

/** A controller for the element fetch tests, with only the options they use. */
function fetchController(o: Pick<BuildControllerOptions, 'store' | 'editable' | 'element' | 'log'>): BuildController {
  return new BuildController({ ...unusedHooks, ...o });
}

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
    expect(inlineFillToken(`<div title=" style='background:var(--a1)'" style="background:#fff">`)).toBeUndefined();
  });

  it('reads an unquoted style', () => {
    // Act, Assert
    expect(inlineFillToken('<div style=background:var(--a2)>')?.name).toBe('--a2');
  });
});

describe('withVisibleBorder', () => {
  it('adds a solid style when a width or colour is set on a borderless element', () => {
    // Act, Assert
    expect(withVisibleBorder('none', { borderWidth: 2 })).toStrictEqual({ borderWidth: 2, borderStyle: 'solid' });
    expect(withVisibleBorder('hidden', { borderColor: '#ff0000' })).toStrictEqual({ borderColor: '#ff0000', borderStyle: 'solid' });
  });

  it('leaves a zero width or an existing style alone', () => {
    // Act, Assert
    expect(withVisibleBorder('none', { borderWidth: 0 })).toStrictEqual({ borderWidth: 0 });
    expect(withVisibleBorder('dashed', { borderWidth: 2 })).toStrictEqual({ borderWidth: 2 });
  });

  it('keeps a visible style the section cannot offer, such as double', () => {
    // Arrange
    const paint = { fill: '#ffffff', borderWidth: 2, borderStyle: 'double', borderColor: '#ff0000', radius: 0, opacity: 1 };
    // Act, Assert
    expect(fillBorderFromPaint(paint).borderStyle).toBe('none');
    expect(withVisibleBorder(paint.borderStyle, { borderWidth: 4 })).toStrictEqual({ borderWidth: 4 });
  });
});

describe('numberToCommit', () => {
  it('commits any number when there is no value yet, such as an elliptical radius', () => {
    // Act, Assert
    expect(numberToCommit('0', null)).toBe(0);
    expect(numberToCommit('0', 0)).toBeUndefined();
    expect(numberToCommit('3', 0)).toBe(3);
  });

  it('commits nothing below the minimum or for unparsed text', () => {
    // Act, Assert
    expect(numberToCommit('-3', 0, 0)).toBeUndefined();
    expect(numberToCommit('abc', null, 0)).toBeUndefined();
  });
});

describe('commitQueue', () => {
  it('fires a waiting commit before an immediate one, so the last choice wins', () => {
    // Arrange
    vi.useFakeTimers();
    const log: string[] = [];
    const queue = commitQueue(300);
    // Act
    queue.later(() => log.push('#ff0000'));
    queue.now(() => log.push('var(--a1)'));
    vi.advanceTimersByTime(300);
    vi.useRealTimers();
    // Assert
    expect(log).toStrictEqual(['#ff0000', 'var(--a1)']);
  });

  it('commits only the last of a drag, when it rests or is flushed', () => {
    // Arrange
    vi.useFakeTimers();
    const log: number[] = [];
    const queue = commitQueue(300);
    // Act
    queue.later(() => log.push(0.2));
    queue.later(() => log.push(0.4));
    vi.advanceTimersByTime(300);
    queue.later(() => log.push(0.6));
    queue.flush();
    vi.advanceTimersByTime(300);
    vi.useRealTimers();
    // Assert
    expect(log).toStrictEqual([0.4, 0.6]);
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
    const ctl = fetchController({ store, editable: () => true, element });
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
    const ctl = fetchController({ store, editable: () => true, element, log: (t) => logged.push(t) });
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
    const ctl = fetchController({ store, editable: () => true, element });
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

describe('arrow values', () => {
  // template('arrow', ...) output from @sage/core primitives.ts (the renderer cannot import core).
  const END = '<svg class="x-arrow" id="a1" data-a data-made="app" data-head="end" viewBox="0 0 324 84" style="position:absolute;left:88px;top:188px;width:324px;height:84px;overflow:visible;color:var(--ink)"><line class="shaft" x1="12" y1="12" x2="302.19" y2="70.04" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path class="head" d="M312 72 L301.21 74.94 L303.17 65.14 Z" fill="currentColor"/></svg>';
  const BOTH = '<svg class="x-arrow" id="a2" data-a data-made="app" data-head="both" viewBox="0 0 24 124" style="position:absolute;left:38px;top:38px;width:24px;height:124px;overflow:visible;color:var(--ink)"><line class="shaft" x1="12" y1="28" x2="12" y2="96" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><path class="head" d="M12 112 L4 96 L20 96 Z" fill="currentColor"/><path class="head" d="M12 12 L20 28 L4 28 Z" fill="currentColor"/></svg>';
  const NONE = '<svg class="x-arrow" id="a3" data-a data-made="app" data-head="none" viewBox="0 0 104 24" style="position:absolute;left:-2px;top:8px;width:104px;height:24px;overflow:visible;color:var(--ink)"><line class="shaft" x1="12" y1="12" x2="92" y2="12" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>';

  it('reads the endpoints, head, width and colour of a template arrow', () => {
    // Act and Assert
    expect(arrowValues(END)).toStrictEqual({ from: { x: 100, y: 200 }, to: { x: 400, y: 260 }, head: 'end', width: 2, color: 'var(--ink)' });
    expect(arrowValues(BOTH)).toStrictEqual({ from: { x: 50, y: 50 }, to: { x: 50, y: 150 }, head: 'both', width: 4, color: 'var(--ink)' });
    expect(arrowValues(NONE)).toStrictEqual({ from: { x: 10, y: 20 }, to: { x: 90, y: 20 }, head: 'none', width: 3, color: 'var(--ink)' });
  });

  it('maps each control to one op', () => {
    // Arrange
    const v = arrowValues(END)!;
    const ends = { from: { x: 100, y: 200 }, to: { x: 400, y: 260 } };
    // Act and Assert
    expect(arrowHeadOp('a1', v, 'both')).toStrictEqual({ op: 'setArrow', args: { id: 'a1', ...ends, head: 'both' } });
    expect(arrowWidthOp('a1', v, 6)).toStrictEqual({ op: 'setArrow', args: { id: 'a1', ...ends, width: 6 } });
    expect(arrowWidthOp('a1', v, 40)?.args).toMatchObject({ width: 24 });
    expect(arrowWidthOp('a1', v, 0.2)?.args).toMatchObject({ width: 1 });
    expect(arrowWidthOp('a1', { ...v, width: 24 }, 30)).toBeNull();
    expect(arrowWidthOp('a1', { ...v, width: 1 }, 0.5)).toBeNull();
    expect(arrowColorOp('a1', 'var(--a1)')).toStrictEqual({ op: 'setStyle', args: { id: 'a1', style: { color: 'var(--a1)' } } });
  });

  it('commits one colour op per pick, and none for the colour it already has', () => {
    // Act and Assert: the drag only moves the picker's draft; the commit sends the op.
    expect(arrowColorCommit('a1', '#ffffff', '#708090')).toStrictEqual({ op: 'setStyle', args: { id: 'a1', style: { color: '#708090' } } });
    expect(arrowColorCommit('a1', '#708090', '#708090')).toBeNull();
    expect(arrowColorCommit('a1', '#ABCDEF', '#abcdef')).toBeNull();
  });

  it('reads a hand-edited arrow as null, so the section is read-only', () => {
    // Act and Assert
    expect(arrowValues(END.replace('</svg>', '<text>x</text></svg>'))).toBeNull();
    expect(arrowValues(END.replace('data-head="end"', 'data-head="both"'))).toBeNull();
    expect(arrowValues(END.replace('class="shaft"', 'class="line"'))).toBeNull();
    expect(arrowValues(END.replace('left:88px;', ''))).toBeNull();
    expect(arrowValues('<div class="x-box" id="b1"></div>')).toBeNull();
  });

  it('reads an arrow whose numbers or viewBox were edited as null, as the sidecar readArrow does', () => {
    // Act and Assert
    expect(arrowValues(END.replace('x2="302.19"', 'x2="250"'))).toBeNull();
    expect(arrowValues(END.replace('viewBox="0 0 324 84"', 'viewBox="0 0 10 10"'))).toBeNull();
    expect(arrowValues(BOTH.replace('M12 12 L20 28', 'M12 14 L20 28'))).toBeNull();
  });

  it('reads attributes only at their own place in the open tag, so a quoted value cannot forge them', () => {
    // Arrange: the true left is 88px; a title carries a fake class, data-head and style.
    const forged = END.replace('<svg class', `<svg title='class="x" data-head="end" style="left:500px;top:188px"' class`);
    // Act and Assert
    expect(arrowValues(forged)).toBeNull();
    expect(arrowValues(END.replace('data-head="end"', "data-head='end'"))).toBeNull();
    expect(arrowValues(END.replace('id="a1"', 'id="a1" id="a2"'))).toBeNull();
    expect(arrowValues(END.replace('id="a1"', 'title="a > b" id="a1"'))).toStrictEqual(arrowValues(END));
  });

  it('agrees with core readArrow on arrows the template makes', () => {
    // Arrange: arrowMarkup is a copy of core arrowParts, so check it against the real one.
    const cases = [[3.3, 7.77, 900.1, -40.5, 'end', 1], [640, 360, 20, 1000, 'both', 24], [0, 0, 0.01, 5, 'none', 7.5], [10, 10, 11, 11, 'both', 3]] as const;
    for (const [fx, fy, tx, ty, head, width] of cases) {
      const html = template('arrow', { id: 'p', from: { x: fx, y: fy }, to: { x: tx, y: ty }, head, width });
      // Act and Assert
      expect(arrowValues(html)).toMatchObject(readArrow(html)!);
    }
  });

  it('matches the arrow only while the canvas box is where its endpoints put it', () => {
    // Arrange: END's box is left 88, top 188; the canvas rounds to whole px.
    const v = arrowValues(END)!;
    // Act and Assert: after a drag the canvas box moves before talk.element answers again.
    expect(arrowCurrent(v, { left: 88, top: 188 })).toBe(true);
    expect(arrowCurrent(v, { left: 300, top: 188 })).toBe(false);
  });
});
