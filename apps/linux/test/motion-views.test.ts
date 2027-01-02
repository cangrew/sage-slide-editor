// The Animation pane's JS motion rows (Direct Building E5b), rendered from the tools.rr fixture.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cue, CuesResult } from '@sage/app-core/cues-protocol';
import { removeCue, retime, setDur, swapEffect } from '@sage/app-core/cues-model';

const sent = vi.hoisted(() => [] as unknown[]);
const appState = vi.hoisted(() => ({ current: {} as unknown }));
vi.mock('../src/renderer/src/store.ts', () => ({ send: (cmd: unknown) => { sent.push(cmd); }, useAppState: () => appState.current }));
const { CueRow } = await import('../src/renderer/src/thumbs/CueRow.tsx');
const { AnimationPane } = await import('../src/renderer/src/animations/AnimationPane.tsx');
const { readNumberEdit } = await import('../src/renderer/src/thumbs/inspector-controls.tsx');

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

describe('AnimationPane JS rows', () => {
  // Arrange: the canvas on tools.rr with the fixture's recorded cues, one build step beside them.
  const spine = [{ id: 'tools', label: 'Tools', beats: [{ id: 'rr', label: 'RR', builds: [{ sel: '#c5', effect: 'in', t: 0 }] }] }];
  const pane = (mode: 'beat' | 'element', selection: { id: string } | null = null, canEdit = true) => {
    appState.current = {
      document: { holds: [{ index: 1, at: 4, label: 'RR', backup: false, beat: 'tools.rr' }] },
      playback: { selectedHold: 1 }, thumbs: { spine }, motion: { cues },
      editing: { selection, canEdit }, animations: { catalog: [], loading: false, status: null },
    };
    return renderToStaticMarkup(createElement(AnimationPane, { initialMode: mode }));
  };

  it('renders CueRow for literal rows and a lock for helper rows in one list', () => {
    // Act
    const html = pane('beat');
    // Assert
    expect(html).toContain(`data-id="inspector.${eyeT}"`);
    expect(html).toContain(`data-id="inspector.${eyeDur}"`);
    expect(html.match(/class="anim-lock-reason">Made by a helper function/g)).toHaveLength(2);
    expect(html).not.toMatch(/cue-locked/);
    expect(html).toContain('data-id="animations.build:tools.rr:0"');
    expect(html.match(/<ol class="anim-rows">/g)).toHaveLength(1);
  });

  it('draws a timeline bar on every listed row, the inline cue rows included', () => {
    // Act
    const html = pane('beat');
    const items = html.match(/<li class="anim-(row|cue)/g) ?? [];
    // Assert
    expect(items.length).toBeGreaterThan(0);
    expect(html.match(/<span class="anim-track">/g)).toHaveLength(items.length);
    expect(html.match(/class="anim-cue"[^>]*>(?:(?!<\/li>).)*class="anim-bar/g)).not.toBeNull();
  });

  it('keeps one list item per inline cue row, with no listitem nested inside the li', () => {
    // Act
    const html = pane('beat');
    // Assert
    expect(html).toContain('class="anim-cue"');
    expect(html).not.toContain('role="listitem"');
  });

  it('renders the selected element\'s literal row as CueRow in Element mode', () => {
    // Act
    const html = pane('element', { id: 'c5-eye' });
    // Assert
    expect(html).toContain(`data-id="inspector.${eyeT}"`);
    expect(html).not.toContain('anim-lock-reason');
  });

  it('renders literal rows read-only when the talk cannot be edited', () => {
    // Act
    const html = pane('element', { id: 'c5-eye' }, false);
    // Assert
    expect(html).not.toContain(`data-id="inspector.${eyeT}"`);
    expect(html).toContain('class="anim-lock-reason">Written in');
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
