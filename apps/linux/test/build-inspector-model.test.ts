// The Fill & Border model (theme tokens, setStyle mapping, the opacity rule), the Timing rows
// and preset picker, and the controller's talk.element fetch on selection.
import { describe, expect, it, vi } from 'vitest';
import type { ElementBuild, ElementResult } from '@sage/app-core/build-protocol';
import type { CanvasObject } from '@sage/app-core/inspector-canvas';
import type { SpineChapter } from '@sage/app-core/inspector';
import {
  THEME_TOKENS, commitQueue, delayToCommit, fillBorderFromPaint, fillBorderFromStyle, fillBorderOp, fillBorderStyle, inlineFillToken,
  lockFor, numberToCommit, opacityAllowed, timingLockHint, timingModel, tokenOf, withVisibleBorder,
} from '../src/renderer/src/thumbs/inspector-model.ts';
import { isElementId } from '../src/shared/element-id.ts';
import { knownPresets, presetChoices, type PresetCardView } from '../src/shared/state/animations.ts';
import { initialState, type AppState } from '../src/shared/state.ts';
import { Store } from '../src/main/state/store.ts';
import { BuildController, type BuildControllerOptions } from '../src/main/build/controller.ts';
import { SidecarError } from '@sage/app-core/sidecar-client';
import { ErrorCode } from '@sage/app-core/sidecar-protocol';
import { cuesResultSchema, type Cue } from '@sage/app-core/cues-protocol';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { askAboutShape } from '../src/shared/commands/claude.ts';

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
  saveText: async () => {},
  selectAfterReload: () => () => {},
  apply: async () => undefined,
  spine: () => undefined,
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

const preset = (id: string, category: string, scope: PresetCardView['scope'] = 'builtin'): PresetCardView => ({
  id, name: id.replace('-', ' '), category, scope, description: null,
});
const CATALOG: readonly PresetCardView[] = [
  preset('fly-in', 'entrance'), preset('fade-out', 'exit'), preset('pulse', 'emphasis'),
  preset('zoom-in', 'entrance', 'library'), preset('fly-in', 'entrance', 'talk'),
];

describe('preset picker', () => {
  it('offers only the presets of one category, a talk preset shadowing its namesake', () => {
    // Act
    const entrances = presetChoices(CATALOG, 'entrance');
    const exits = presetChoices(CATALOG, 'exit');
    // Assert
    expect(entrances.map((p) => [p.id, p.scope])).toStrictEqual([['fly-in', 'talk']]);
    expect(exits.map((p) => p.id)).toStrictEqual(['fade-out']);
  });

  it('resolves the catalog by id, the talk scope winning', () => {
    // Act
    const known = knownPresets([preset('x', 'entrance', 'talk'), preset('x', 'exit', 'builtin')]);
    // Assert
    expect([...known]).toStrictEqual([['x', 'entrance']]);
  });

  it('leaves out a library preset, which core cannot play until it is copied into the talk', () => {
    // Act
    const known = knownPresets(CATALOG);
    // Assert
    expect(known.has('zoom-in')).toBe(false);
    expect(presetChoices(CATALOG, 'entrance').some((p) => p.id === 'zoom-in')).toBe(false);
  });

  it('never lets a library preset shadow the built-in with its id', () => {
    // Act
    const known = knownPresets([preset('fly-in', 'entrance'), preset('fly-in', 'exit', 'library')]);
    // Assert
    expect(known.get('fly-in')).toBe('entrance');
    expect(presetChoices([preset('fly-in', 'entrance'), preset('fly-in', 'exit', 'library')], 'exit')).toStrictEqual([]);
  });
});

describe('timingModel', () => {
  const chapters: SpineChapter[] = [{
    id: 'ch', label: 'Ch', beats: [
      { id: 'a', label: 'A', builds: [{ sel: '#p', preset: 'fly-in', t: 0.4 }, { sel: '#q', effect: 'in' }] },
      { id: 'b', label: 'B', builds: [{ sel: '#p', effect: 'out' }, { sel: '#p', preset: 'pulse' }] },
    ],
  }];

  it('reads where an element appears and leaves from the spine and catalog', () => {
    // Act
    const m = timingModel(chapters, 'p', knownPresets(CATALOG));
    // Assert
    expect(m.appears).toStrictEqual({ beat: 'ch.a', t: 0.4, relative: false, preset: 'fly-in', label: 'fly-in' });
    expect(m.leaves).toStrictEqual({ beat: 'ch.b', t: null, relative: false, preset: null, label: 'Disappear' });
    expect(m.count).toBe(3);
    expect(m.unknown).toBe(false);
    expect([m.appearsLocked, m.leavesLocked]).toStrictEqual([false, false]);
    expect(m.beats).toStrictEqual([{ ref: 'ch.a', label: 'Ch: A' }, { ref: 'ch.b', label: 'Ch: B' }]);
  });

  it('finds no entrance in a preset step the catalog does not know', () => {
    // Act
    const m = timingModel(chapters, 'p', new Map());
    // Assert
    expect(m.appears).toBeNull();
    expect(m.leaves?.beat).toBe('ch.b');
    expect(m.unknown).toBe(true);
    // Only the side whose step cannot be found is locked.
    expect([m.appearsLocked, m.leavesLocked]).toStrictEqual([true, false]);
  });

  it('marks a delay that counts from the previous step', () => {
    // Arrange
    const withPrev: SpineChapter[] = [{ id: 'ch', label: 'Ch', beats: [{ id: 'a', label: 'A', builds: [
      { sel: '#q', effect: 'in', t: 1 }, { sel: '#p', effect: 'in', start: 'with', t: 0.5 }] }] }];
    // Act and Assert
    expect(timingModel(withPrev, 'p', new Map()).appears?.relative).toBe(true);
    expect(timingModel(withPrev, 'q', new Map()).appears?.relative).toBe(false);
  });

  it('clamps a typed delay as main does and skips one that changes nothing', () => {
    // Act and Assert
    expect(delayToCommit(0.4, -1)).toBe(0);
    expect(delayToCommit(0.4, 90)).toBe(60);
    expect(delayToCommit(null, -1)).toBeNull();
    expect(delayToCommit(0, -1)).toBeNull();
    expect(delayToCommit(60, 90)).toBeNull();
    expect(delayToCommit(null, 1.5)).toBe(1.5);
  });

  it('blames a catalog that is loading or failed before an unknown preset', () => {
    // Act and Assert
    expect(timingLockHint({ loading: true, status: null })).toMatch(/Loading presets/);
    expect(timingLockHint({ loading: false, status: 'Sidecar is down' })).toMatch(/did not load \(Sidecar is down\); reload/);
    expect(timingLockHint({ loading: false, status: null })).toMatch(/catalog does not know/);
  });

  it('has no rows without a spine or for an element nothing builds', () => {
    // Act and Assert
    expect(timingModel(null, 'p', new Map())).toStrictEqual({
      appears: null, leaves: null, count: 0, unknown: false, appearsLocked: false, leavesLocked: false, beats: [],
    });
    expect(timingModel(chapters, 'r', new Map()).count).toBe(0);
  });

  it('shows Timing only for the element ids build.timing accepts', () => {
    // Act and Assert
    expect(['p', '_a-1'].map(isElementId)).toStrictEqual([true, true]);
    expect(['1a', 'a b', '.c', ''].map(isElementId)).toStrictEqual([false, false, false, false]);
  });
});

describe('lockFor', () => {
  const fixture = resolve(import.meta.dirname, '../../../tests/rpc/motion/talk.cues.response.json');
  const { cues } = cuesResultSchema.parse((JSON.parse(readFileSync(fixture, 'utf8')) as { result: unknown }).result);
  const rowsOf = (list: readonly Cue[]) => ({ cues: list, loaded: true, error: null });
  const motion = rowsOf(cues);
  const unlocked = { opacity: false, timing: false, unknown: false, ask: { timing: null, opacity: null } };
  const eye = cues.find((c) => c.sel === '#c5-eye')!;
  const buildCue = (sel: string): Cue => ({
    ...eye, origin: 'build', build: 0, key: undefined, file: undefined, range: undefined, loc: undefined, sel, targets: [sel],
  });

  it('locks the opacity and Timing of #c5-eye and asks Claude about its motion', () => {
    const lock = lockFor('c5-eye', motion);
    expect([lock.opacity, lock.timing]).toStrictEqual([true, true]);
    expect(lock.ask.timing).toMatchObject({ id: 'c5-eye', topic: 'motion', beat: eye.beat, cue: { beat: eye.beat, method: 'in', sel: '#c5-eye' } });
  });

  it('leaves an app-made box unlocked, even with a build entrance and a JS anim that does not fade it', () => {
    const move = { ...eye, method: 'anim', opacity: false, lock: null, sel: '#n1', targets: ['#n1'] };
    expect(lockFor('n1', rowsOf([...cues, buildCue('#n1'), move]))).toStrictEqual(unlocked);
  });

  it('locks both controls while the rows are unknown: never fetched, or the fetch failed', () => {
    const locked = { opacity: true, timing: true, unknown: true, ask: { timing: null, opacity: null } };
    expect(lockFor('n1', { cues: [], loaded: false, error: null })).toStrictEqual(locked);
    expect(lockFor('n1', { cues: [], loaded: false, error: 'sidecar died' })).toStrictEqual(locked);
  });

  it('leaves a claude-made box with build steps only unlocked', () => {
    expect(lockFor('n2', rowsOf([...cues, buildCue('#n2')]))).toStrictEqual(unlocked);
  });

  it('still locks an element a helper row targets', () => {
    const lock = lockFor('tc-rr', motion);
    expect([lock.opacity, lock.timing]).toStrictEqual([true, true]);
    expect(lock.ask.timing?.cue).toMatchObject({ method: 'B.lib.tools.tool', sel: '#tc-rr', reason: 'helper' });
  });

  it('locks the opacity of a JS anim that only dims it, but not its Timing', () => {
    const lock = lockFor('gl', motion);
    expect([lock.opacity, lock.timing, lock.ask.timing]).toStrictEqual([true, false, null]);
    expect(lock.ask.opacity?.cue).toMatchObject({ method: 'anim', sel: '#gl' });
  });

  it('locks Timing for the absolute T. calls and words', () => {
    const rows = ['T.in', 'T.hide', 'words'].map((method) => ({ ...eye, method, opacity: false, sel: '#w', targets: ['#w'] }));
    expect(rows.map((c) => lockFor('w', rowsOf([c])).timing)).toStrictEqual([true, true, true]);
  });

  it('asks about the call that owns each lock', () => {
    const out = { ...eye, method: 'out', opacity: false, sel: '#x', targets: ['#x'] };
    const dim = { ...eye, method: 'anim', opacity: true, sel: '#x', targets: ['#x'] };
    const lock = lockFor('x', rowsOf([out, dim]));
    expect([lock.ask.timing?.cue?.method, lock.ask.opacity?.cue?.method]).toStrictEqual(['out', 'anim']);
  });

  it('sends an ask the claude.askAbout schema accepts, whatever the row selector', () => {
    const ids = Array.from({ length: 70 }, (_, i) => `#item-${i}`);
    const group = { ...eye, sel: ids.join(', '), targets: ids, method: 'B.lib.' + 'x'.repeat(600), lock: 'helper' as const };
    const schema = z.object(askAboutShape);
    const asks = [lockFor('item-3', rowsOf([group])), ...cues.flatMap((c) => c.targets).map((t) => lockFor(t.slice(1), motion))]
      .flatMap((l) => [l.ask.timing, l.ask.opacity]).filter((a) => a !== null);
    expect(asks.length).toBeGreaterThan(1);
    for (const a of asks) expect(schema.safeParse(a).success).toBe(true);
    expect(lockFor('item-3', rowsOf([group])).ask.timing?.cue?.sel).toBe('#item-3');
  });
});
