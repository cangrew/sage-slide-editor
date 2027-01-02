// The Animation pane's JS motion rows (Direct Building E5b), rendered from the tools.rr fixture.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cue, CuesResult } from '@sage/app-core/cues-protocol';
import { removeCue, retime, setDur, setOpt, swapEffect } from '@sage/app-core/cues-model';

const sent = vi.hoisted(() => [] as unknown[]);
// A hooks harness: while `on`, useState, useRef and useEffect keep their slots here, so a field
// component can be called as a function and driven by its handlers, with no DOM renderer.
const hooks = vi.hoisted(() => ({ on: false, slots: [] as unknown[], i: 0 }));
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>();
  const slot = (init: unknown) => { const i = hooks.i++; if (!(i in hooks.slots)) hooks.slots[i] = init; return i; };
  const useEffect = (fn: () => void, deps: unknown[]) => {
    const i = hooks.i++;
    const prev = hooks.slots[i] as unknown[] | undefined;
    if (prev && deps.every((d, k) => Object.is(d, prev[k]))) return;
    hooks.slots[i] = deps;
    fn();
  };
  return {
    ...react,
    useState: (init: unknown) => {
      if (!hooks.on) return react.useState(init);
      const i = slot(init);
      return [hooks.slots[i], (v: unknown) => { hooks.slots[i] = v; }];
    },
    useRef: (init: unknown) => (hooks.on ? hooks.slots[slot({ current: init })] : react.useRef(init)),
    useEffect: (fn: () => void, deps: unknown[]) => (hooks.on ? useEffect(fn, deps) : react.useEffect(fn, deps)),
  };
});
vi.mock('../src/renderer/src/store.ts', () => ({ send: (cmd: unknown) => { sent.push(cmd); }, useAppState: () => ({}) }));
const { CueRow, OptField, readOptEdit } = await import('../src/renderer/src/thumbs/CueRow.tsx');
const { readNumberEdit } = await import('../src/renderer/src/thumbs/inspector-controls.tsx');

const fixture = resolve(__dirname, '../../../tests/rpc/motion/talk.cues.response.json');
const cues = (JSON.parse(readFileSync(fixture, 'utf8')) as { result: CuesResult }).result.cues;
const eye = cues.find((c) => c.method === 'in' && c.sel === '#c5-eye')!;
const helper = cues.find((c) => c.method === 'B.lib.tools.tool')!;
const out = cues.find((c) => c.method === 'out' && c.origin === 'js')!;
const eyeT = 'cue-t.tools.rr.in.#c5-eye.0';
const eyeDur = 'cue-dur.tools.rr.in.#c5-eye.0';
const eyeOpt = (name: string) => `cue-opt-${name}.tools.rr.in.#c5-eye.0`;
const as = (cue: Cue, method: string, editable: string[]): Cue => ({ ...cue, method, key: { ...cue.key!, method }, editable, opts: {} });

type Props = Record<string, unknown> & { children?: ReactNode };

/** Every element of CueRow's own output (child components are not rendered, only listed). */
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...elements(node.props.children)];
}
const tree = (cue: Cue) => elements(CueRow({ cue }));
const withProp = (cue: Cue, name: string, value: unknown) => tree(cue).find((e) => e.props[name] === value)!;

beforeEach(() => { sent.length = 0; });

describe('CueRow', () => {
  it('gives an editable row an effect select, t and dur fields, and delete', () => {
    // Act
    const html = renderToStaticMarkup(CueRow({ cue: eye }));
    // Assert
    expect(html).toContain(`data-id="inspector.${eyeT}"`);
    expect(html).toContain(`data-id="inspector.${eyeDur}"`);
    expect(html).toMatch(/<select[^>]*aria-label="Effect"/);
    expect([...html.matchAll(/<option value="(\w+)"/g)].map((m) => m[1])).toStrictEqual(['in', 'out', 'words']);
    expect(html).toContain('aria-label="Delete"');
  });

  it('shows a locked row with its reason, file:line and count, and no inputs', () => {
    // Act
    const html = renderToStaticMarkup(CueRow({ cue: { ...helper, count: 3 }, onAsk: () => {} }));
    // Assert
    expect(html).toContain('Made by a helper function · lib/tools.js:55');
    expect(html).toContain('×3');
    expect(html).toContain('Ask Claude');
    expect(html).not.toMatch(/<input|<select/);
  });

  it('commits t, dur, effect and delete as the cue model ops through edit.apply', () => {
    // Act
    (withProp(eye, 'id', eyeT).props.onCommit as (v: number) => void)(1.2);
    (withProp(eye, 'id', eyeDur).props.onCommit as (v: number) => void)(0.5);
    (withProp(eye, 'aria-label', 'Effect').props.onChange as (e: unknown) => void)({ target: { value: 'words' } });
    (withProp(eye, 'aria-label', 'Delete').props.onClick as () => void)();
    // Assert
    expect(sent).toStrictEqual([retime(eye, 1.2), setDur(eye, 0.5), swapEffect(eye, 'words'), removeCue(eye)]
      .map((op) => ({ type: 'edit.apply', op })));
  });

  it('selects its target when the row is clicked', () => {
    // Act
    (tree(eye)[0]!.props.onClick as () => void)();
    // Assert
    expect(sent).toStrictEqual([{ type: 'canvas.selectObject', id: 'c5-eye' }]);
  });

  it('keeps clicks on the fields from selecting the row target', () => {
    // Arrange
    const stopPropagation = vi.fn();
    // Act
    (withProp(out, 'className', 'cue-fields').props.onClick as (e: unknown) => void)({ stopPropagation });
    // Assert
    expect(stopPropagation).toHaveBeenCalledOnce();
    expect(sent).toStrictEqual([]);
  });

  it('gives each row its own field ids', () => {
    // Act
    const ids = cues.filter((c) => c.lock === null && c.origin === 'js')
      .flatMap((c) => tree(c).map((e) => e.props.id).filter((id) => typeof id === 'string'));
    // Assert
    expect(ids.length).toBeGreaterThan(2);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('shows a build row read only, with no delete', () => {
    // Arrange
    const build: Cue = { ...eye, origin: 'build', build: 0, key: undefined, file: undefined, range: undefined, editable: [] };
    // Act
    const html = renderToStaticMarkup(CueRow({ cue: build }));
    // Assert
    expect(html).not.toMatch(/<input|<select|aria-label="Delete"/);
  });
});

describe('CueRow options popover', () => {
  type Commit = (v: unknown) => void;
  const commitOf = (cue: Cue, id: string) => withProp(cue, 'id', id).props.onCommit as Commit;

  it('lists the option fields with their values and the defaults as placeholders', () => {
    // Act
    const y = withProp(eye, 'id', eyeOpt('y')).props;
    const x = withProp(eye, 'id', eyeOpt('x')).props;
    // Assert
    expect(tree(eye).filter((e) => typeof e.props.id === 'string' && e.props.id.startsWith('cue-opt-')).map((e) => e.props.name))
      .toStrictEqual(['y', 'x', 'scale', 'blur', 'stagger', 'ease', 'op']);
    expect([y.value, y.placeholder, y.disabled]).toStrictEqual([14, 40, false]);
    expect([x.value, x.placeholder]).toStrictEqual([undefined, 0]);
  });

  it('renders the written value and the default placeholder into the input', () => {
    // Act
    const html = renderToStaticMarkup(CueRow({ cue: eye }));
    // Assert
    expect(html).toContain(`<input type="text" placeholder="40" data-id="inspector.${eyeOpt('y')}" value="14"/>`);
  });

  it('sets y and clears it to null through setOpt', () => {
    // Act
    const edits = [readOptEdit('20', 14, 40), readOptEdit('', 14, 40)];
    edits.forEach((v) => commitOf(eye, eyeOpt('y'))(v));
    // Assert
    expect(edits).toStrictEqual([20, null]);
    expect(sent).toStrictEqual([setOpt(eye, 'y', 20), setOpt(eye, 'y', null)].map((op) => ({ type: 'edit.apply', op })));
  });

  it('adds an absent key, keeps ease as text and rejects text that is not a number', () => {
    // Act
    const edits = [readOptEdit('-5', undefined, 0), readOptEdit('in', undefined, 'out'), readOptEdit('abc', undefined, 12)];
    commitOf(eye, eyeOpt('x'))(edits[0]);
    commitOf(eye, eyeOpt('ease'))(edits[1]);
    // Assert
    expect(edits).toStrictEqual([-5, 'in', 'invalid']);
    expect(sent).toStrictEqual([setOpt(eye, 'x', -5), setOpt(eye, 'ease', 'in')].map((op) => ({ type: 'edit.apply', op })));
  });

  it('disables a key the row cannot edit', () => {
    // Arrange: count's format default is not a literal, so the sidecar never lists it as editable.
    const count = as(eye, 'count', ['t', 'dur', 'from']);
    // Act
    const field = (name: string) => withProp(count, 'id', `cue-opt-${name}.tools.rr.count.#c5-eye.0`).props;
    // Assert
    expect([field('from').disabled, field('format').disabled]).toStrictEqual([false, true]);
  });

  it('gives hide no popover and show one with op', () => {
    // Act
    const hasPopover = (cue: Cue) => tree(cue).some((e) => e.props.className === 'cue-opts');
    // Assert: show has an options slot (op) since E1.3, so hide is the method with none.
    expect(hasPopover(as(eye, 'hide', ['t', 'method']))).toBe(false);
    expect(hasPopover(as(eye, 'show', ['t', 'method', 'op']))).toBe(true);
  });
});

describe('OptField', () => {
  type Input = { value: string; onChange: (e: unknown) => void; onBlur: () => void; onKeyDown: (e: unknown) => void };
  const enter = { key: 'Enter', preventDefault: () => {} };

  /** Mounts a y field written as 14; `input(value)` renders it (again) and returns its input's props. */
  function mount() {
    const onCommit = vi.fn();
    hooks.slots = [];
    const input = (value: unknown = 14): Input => {
      hooks.on = true;
      hooks.i = 0;
      try {
        const field = OptField({ id: 'y', name: 'y', value: value as number, placeholder: 40, disabled: false, onCommit });
        return elements(field).find((e) => e.type === 'input')!.props as unknown as Input;
      } finally { hooks.on = false; }
    };
    const type = (text: string) => input().onChange({ target: { value: text } });
    return { onCommit, input, type };
  }

  it('sends one edit for Enter then blur before the row is reread', () => {
    // Arrange
    const { onCommit, input, type } = mount();
    type('');
    // Act
    input().onKeyDown(enter);
    input().onBlur();
    // Assert
    expect(onCommit.mock.calls).toStrictEqual([[null]]);
  });

  it('sends nothing for untouched or same-value text, and reverts text that is not a number', () => {
    // Arrange
    const { onCommit, input, type } = mount();
    // Act
    input().onBlur();
    type(' 14.0');
    input().onKeyDown(enter);
    const same = input().value;
    type('abc');
    input().onBlur();
    // Assert
    expect(onCommit).not.toHaveBeenCalled();
    expect([same, input().value]).toStrictEqual(['14', '14']);
  });

  it('follows the reread value and commits the next edit', () => {
    // Arrange
    const { onCommit, input, type } = mount();
    type('20');
    input().onKeyDown(enter);
    // Act
    const reread = input(20).value;
    type('30');
    input(20).onBlur();
    // Assert
    expect(reread).toBe('20');
    expect(onCommit.mock.calls).toStrictEqual([[20], [30]]);
  });
});

describe('readNumberEdit', () => {
  it('leaves an untouched rounded value unchanged', () => {
    // Act and Assert: 0.125 shows "0.13" and 0.004 shows "0"; leaving either field rewrites nothing.
    expect(readNumberEdit('0.13', 0.125)).toBe('unchanged');
    expect(readNumberEdit('0', 0.004)).toBe('unchanged');
  });

  it('reads a typed number and rejects text that is not one', () => {
    // Act and Assert
    expect(readNumberEdit('0.2', 0.125)).toBe(0.2);
    expect(readNumberEdit('abc', 0.125)).toBe('invalid');
    expect(readNumberEdit('0.40', 0.4)).toBe('unchanged');
  });
});
