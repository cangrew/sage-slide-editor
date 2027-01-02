// The Animation pane's JS motion rows (Direct Building E5b), rendered from the tools.rr fixture.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cue, CuesResult } from '@sage/app-core/cues-protocol';
import { removeCue, retime, setDur, setOpt, swapEffect } from '@sage/app-core/cues-model';

const sent = vi.hoisted(() => [] as unknown[]);
vi.mock('../src/renderer/src/store.ts', () => ({ send: (cmd: unknown) => { sent.push(cmd); }, useAppState: () => ({}) }));
const { CueRow } = await import('../src/renderer/src/thumbs/CueRow.tsx');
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
  type Commit = (text: string) => boolean;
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

  it('sets y and clears it to null through setOpt', () => {
    // Act
    const accepted = [commitOf(eye, eyeOpt('y'))('20'), commitOf(eye, eyeOpt('y'))('')];
    // Assert
    expect(accepted).toStrictEqual([true, true]);
    expect(sent).toStrictEqual([setOpt(eye, 'y', 20), setOpt(eye, 'y', null)].map((op) => ({ type: 'edit.apply', op })));
  });

  it('adds an absent key, keeps ease as text and rejects text that is not a number', () => {
    // Act
    const accepted = [commitOf(eye, eyeOpt('x'))('-5'), commitOf(eye, eyeOpt('ease'))('in'), commitOf(eye, eyeOpt('blur'))('abc')];
    // Assert
    expect(accepted).toStrictEqual([true, true, false]);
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
