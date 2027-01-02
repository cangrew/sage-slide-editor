// The Animation pane's JS motion rows (Direct Building E5b), rendered from the tools.rr fixture.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cue, CuesResult } from '@sage/app-core/cues-protocol';
import { removeCue, retime, setDur, swapEffect } from '@sage/app-core/cues-model';

const sent = vi.hoisted(() => [] as unknown[]);
const appState = vi.hoisted(() => ({ current: {} as unknown }));
vi.mock('../src/renderer/src/store.ts', () => ({ send: (cmd: unknown) => { sent.push(cmd); }, useAppState: () => appState.current }));
const { CueRow } = await import('../src/renderer/src/thumbs/CueRow.tsx');
const { readNumberEdit } = await import('../src/renderer/src/thumbs/inspector-controls.tsx');
const { MotionLockHint, TimingSection } = await import('../src/renderer/src/thumbs/TimingSection.tsx');
const { jsTiming } = await import('../src/renderer/src/thumbs/inspector-model.ts');
const { initialAnimations } = await import('../src/shared/state/animations.ts');

const fixture = resolve(__dirname, '../../../tests/rpc/motion/talk.cues.response.json');
const cues = (JSON.parse(readFileSync(fixture, 'utf8')) as { result: CuesResult }).result.cues;
const eye = cues.find((c) => c.method === 'in' && c.sel === '#c5-eye')!;
const helper = cues.find((c) => c.method === 'B.lib.tools.tool')!;
const out = cues.find((c) => c.method === 'out' && c.origin === 'js')!;
const eyeT = 'cue-t.tools.rr.in.#c5-eye.0';
const eyeDur = 'cue-dur.tools.rr.in.#c5-eye.0';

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

describe('TimingSection JS rows', () => {
  const motion = { cues, files: {}, loaded: true, generation: 1, error: null };
  const section = (id: string) => {
    appState.current = {
      animations: initialAnimations, thumbs: { spine: null }, document: { holds: [] }, playback: { selectedHold: null }, motion,
    };
    return elements(TimingSection({ id }));
  };

  const hints = (tree: ReactElement<Props>[]) => tree.filter((e) => e.type === MotionLockHint).map((e) => e.props.what);
  const askOf = (tree: ReactElement<Props>[]) => {
    (tree.find((e) => e.type === MotionLockHint)!.props.ask as () => void)();
    return sent.at(-1) as { cue: { method: string } };
  };

  it('#c5-eye has an editable entrance', () => {
    // Act
    const js = jsTiming('c5-eye', motion);
    const tree = section('c5-eye');
    // Assert
    expect(js).toStrictEqual({ appears: eye, leaves: null, locked: false, lockedRow: null });
    expect(tree.filter((e) => e.type === CueRow).map((e) => e.props.cue)).toStrictEqual([eye]);
    expect(hints(tree)).toStrictEqual(['when it leaves']);
  });

  it('a B.lib.tools.tool element stays locked', () => {
    // Act
    const js = jsTiming('tc-rr', motion);
    const tree = section('tc-rr');
    // Assert
    expect(js).toStrictEqual({ appears: null, leaves: null, locked: true, lockedRow: helper });
    expect(tree.some((e) => e.type === CueRow)).toBe(false);
    expect(hints(tree)).toStrictEqual(['when it appears and leaves']);
    expect(askOf(tree).cue.method).toBe('B.lib.tools.tool');
  });

  it('keeps a group exit locked, since an edit would change every element it names', () => {
    // Act
    const tree = section('mp');
    // Assert
    expect(out.sel).toContain('#mp,');
    expect(tree.some((e) => e.type === CueRow)).toBe(false);
    expect(jsTiming('mp', motion).lockedRow).toBe(out);
    expect(askOf(tree).cue.method).toBe('out');
  });

  it('edits a literal JS exit and asks about the locked helper, not the literal row', () => {
    // Arrange
    const own = { sel: '#x', targets: ['#x'] };
    const exit = { ...eye, ...own, method: 'out' };
    const rig = cues.find((c) => c.method === 'B.lib.device.rigShow')!;
    const local = { ...motion, cues: [{ ...eye, ...own }, exit, { ...rig, targets: ['#x'] }] };
    appState.current = { ...(appState.current as object), motion: local };
    // Act
    const tree = elements(TimingSection({ id: 'x' }));
    // Assert
    expect(tree.filter((e) => e.type === CueRow).map((e) => e.props.cue)).toStrictEqual(local.cues.slice(0, 2));
    expect(hints(tree)).toStrictEqual(['its other JS entrance or exit']);
    expect(askOf(tree).cue.method).toBe('B.lib.device.rigShow');
  });
});
