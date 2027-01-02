// talk_element (F5.1): Claude reads one element through the same elementInfo as talk.element,
// plus the talkCues rows that animate it; editReport is the shared report of element and spine edits.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadTalk, validateTalk } from '@sage/core';
import { compose } from '../src/build/compose.ts';
import { editReport } from '../src/claude/element-tools.ts';
import type { FrameRenderer } from '../src/claude/frames.ts';
import { talkTools, type ToolContext } from '../src/claude/tools.ts';
import { summarize } from '../src/claude/translate.ts';
import { applyEdit } from '../src/edit.ts';
import type { EditParams, EditResult } from '../src/protocol.ts';
import { tempTalk } from './helpers.ts';

const noFrames: FrameRenderer = { render: async () => ({ errors: [] }), close: async () => {} };
const fail = async (): Promise<never> => { throw new Error('not used'); };

let cleanup = () => {};
afterEach(() => cleanup());

function appTool(root: string, name: string, edit?: ToolContext['edit']) {
  const ctx: ToolContext = {
    talkRoot: root, layout: fail, build: fail, materials: () => ({ dirs: [], entries: [] }) as never,
    app: { state: fail, goto: fail }, frames: noFrames, ...(edit ? { edit } : {}),
  };
  const tool = talkTools(ctx).find((t) => t.name === name)!;
  return async (args: Record<string, unknown>) => {
    const r = await tool.handler(args);
    return { text: r.content.map((c) => c.text).join('\n'), isError: !!r.isError };
  };
}

function elementTool(root: string) {
  const tool = appTool(root, 'talk_element');
  return (id: string) => tool({ id });
}

function talk() {
  const t = tempTalk();
  cleanup = t.cleanup;
  return t.root;
}

describe('talk_element', () => {
  it('#c5-eye reports its scene and JS rows', async () => {
    const r = await elementTool(talk())('c5-eye');
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toContain('#c5-eye in scenes/tools.html (root #c5), made by the author.');
    expect(r.text).toContain('<div class="eyebrow" id="c5-eye"');
    expect(r.text).toContain('Builds: none.');
    expect(r.text).toMatch(/tools\.rr\tjs in #c5-eye\t0\.4\.\.1\.2 s\tbeats\/tools\.js@\d+-\d+\teditable: [^\n]*dur/);
  });

  it('an unknown id', async () => {
    const r = await elementTool(talk())('nope');
    expect(r).toEqual({ isError: true, text: expect.stringMatching(/^no element #nope in any scene file/) });
  });

  it('a duplicate id', async () => {
    const root = talk();
    const scene = path.join(root, 'scenes/results.html');
    fs.writeFileSync(scene, fs.readFileSync(scene, 'utf8').replace(/(<div[^>]* id="[^"]+"[^>]*>)/, '$1<i id="c5-eye"></i>'));
    const r = await elementTool(root)('c5-eye');
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/^#c5-eye is in scenes\/\w+\.html and scenes\/\w+\.html\. Read those scene files, or rename one of the ids\.$/);
  });

  it('a duplicate id in one scene file', async () => {
    const root = talk();
    const scene = path.join(root, 'scenes/tools.html');
    fs.writeFileSync(scene, fs.readFileSync(scene, 'utf8').replace('Patch evaluation methodology', '$&<i id="c5-eye"></i>'));
    const r = await elementTool(root)('c5-eye');
    expect(r).toEqual({ isError: true, text: '#c5-eye appears 2 times in scenes/tools.html. Read that scene file, or rename one of the ids.' });
  });

  it('accepts a leading # and rejects what talk.element rejects', async () => {
    const root = talk();
    const scene = path.join(root, 'scenes/results.html');
    fs.writeFileSync(scene, fs.readFileSync(scene, 'utf8').replace(/(<div[^>]* id="[^"]+"[^>]*>)/, '$1<i id=""></i>'));
    const tool = elementTool(root);
    expect((await tool('#c5-eye')).text).toContain('#c5-eye in scenes/tools.html');
    const bad = { isError: true, text: 'id: expected an element id such as c5-eye (letters, digits, _ and -)' };
    for (const id of ['', '  ', '#', '1a', 'a'.repeat(129)]) expect(await tool(id)).toEqual(bad);
  });

  it('caps the html of a large element and lists motion on the elements inside it', async () => {
    const root = talk();
    const beats = path.join(root, 'beats/tools.js');
    fs.writeFileSync(beats, fs.readFileSync(beats, 'utf8').replace(/( *)B\.in\('#c5-total'.*\n/, "$&$1B.in('#c5-total .sub', p + 3.2, { dur: 0.5 });\n"));
    const r = await elementTool(root)('c5');
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toMatch(/\(\d+ more characters cut; Read scenes\/tools\.html for the rest\)/);
    expect(r.text).toMatch(/tools\.rr\tjs in #c5-eye\t/);
    expect(r.text).toMatch(/\tjs in #c5-total \.sub\t/);
  });

  it('matches a motion key by its whole id, even when the id holds a slash', async () => {
    const root = talk();
    const results = path.join(root, 'scenes/results.html');
    fs.writeFileSync(results, fs.readFileSync(results, 'utf8').replace(/(<div[^>]* id="[^"]+"[^>]*>)/, '$1<i id="tin/x">z</i>'));
    const beats = path.join(root, 'beats/tools.js');
    fs.writeFileSync(beats, fs.readFileSync(beats, 'utf8').replace(/( *)B\.in\('#tin'.*\n/, "$&$1B.in('#tin\\\\/x', 0.3, { dur: 0.2 });\n"));
    const r = await elementTool(root)('tin');
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toMatch(/\tjs in #tin\t/);
    expect(r.text).not.toContain('#tin\\/x');
  });

  it('leaves out motion on an inner id that is also written in another scene file', async () => {
    const root = talk();
    const results = path.join(root, 'scenes/results.html');
    fs.writeFileSync(results, fs.readFileSync(results, 'utf8').replace(/(<div[^>]* id="[^"]+"[^>]*>)/, '$1<i id="m-rr"></i>'));
    const beats = path.join(root, 'beats/tools.js');
    fs.writeFileSync(beats, fs.readFileSync(beats, 'utf8').replace(/( *)B\.in\('#tin'.*\n/, "$&$1B.in('#m-rr', 0.3, { dur: 0.2 });\n"));
    const r = await elementTool(root)('tc-rr');
    expect(r.isError, r.text).toBe(false);
    expect(r.text).not.toMatch(/\tjs in #m-rr\t/);
    expect(r.text).toContain('Motion on #m-rr is left out: each of those ids is also written elsewhere in the scene files, so its rows may animate another copy.');
  });

  it('never cuts the html inside a surrogate pair', async () => {
    const root = talk();
    const scene = path.join(root, 'scenes/tools.html');
    // The 4000th code unit of the outerHTML is the high half of a surrogate pair.
    fs.writeFileSync(scene, fs.readFileSync(scene, 'utf8').replace(/<div class="eyebrow" id="c5-eye"[^>]*>/, (m) => m + 'x'.repeat(3999 - m.length) + '\u{1D400}'.repeat(4)));
    const r = await elementTool(root)('c5-eye');
    expect(r.isError, r.text).toBe(false);
    expect(r.text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });

  it('summarizes its row as the element id', () => {
    expect(summarize('mcp__talk__talk_element', { id: 'c5-eye' }, '/t')).toEqual({ summary: '#c5-eye' });
    expect(summarize('mcp__talk__talk_element', { id: ' #c5-eye' }, '/t')).toEqual({ summary: '#c5-eye' });
    expect(summarize('mcp__talk__talk_element', { id: 'a'.repeat(100) }, '/t').summary).toHaveLength(41);
  });
});

describe('talk_insert_element', () => {
  const files = ['talk.json', 'scenes/tools.html'];
  const read = (root: string) => files.map((f) => fs.readFileSync(path.join(root, f), 'utf8'));
  const errors = (root: string) => validateTalk(loadTalk(root)).filter((d) => d.severity === 'error');
  /** talk.edit as Claude, without the rebuild: the hold list and diagnostics are the test's. */
  const edits: EditParams[] = [];
  const claudeEdit = (root: string) => async (p: EditParams): Promise<EditResult> => {
    edits.push(p);
    return { ...applyEdit(root, null, p, 'claude'), ok: true, diagnostics: [], holds: [{ index: 9, at: 40, beat: 'tools.d4c', label: 'D4C', chapter: 'tools' } as never] };
  };
  afterEach(() => { vi.restoreAllMocks(); edits.length = 0; });

  it('writes the bytes the GUI composite writes, apart from data-made="claude", and validates clean', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const intent = { kind: 'text', beat: 'tools.d4c', text: 'Hello', at: { x: 600, y: 300 } } as const;
    const gui = tempTalk(), claude = tempTalk();
    cleanup = () => { gui.cleanup(); claude.cleanup(); };
    const before = errors(claude.root);
    applyEdit(gui.root, null, compose(loadTalk(gui.root), { intent: 'insert', ...intent }).op as EditParams);
    const r = await appTool(claude.root, 'talk_insert_element', claudeEdit(claude.root))(intent);
    expect(r.isError, r.text).toBe(false);
    expect(r.text.split('\n')).toEqual([
      'Inserted #c5-x-text-0000 (text) into #c5 at beat tools.d4c, with a fade in there and a fade out at beat results.rq1.',
      'Changed: scenes/tools.html, talk.json.', 'It is hold 9 at t = 40 s.',
    ]);
    expect(edits).toHaveLength(1);
    expect(read(claude.root).join('').match(/data-made="claude"/g)).toHaveLength(1);
    expect(read(claude.root).map((x) => x.replace('data-made="claude"', 'data-made="app"'))).toEqual(read(gui.root));
    expect(errors(claude.root)).toEqual(before);
  });

  it('refuses a chapter with no scene and a bad intent, writing nothing', async () => {
    const root = talk();
    const tool = appTool(root, 'talk_insert_element', claudeEdit(root));
    expect(await tool({ kind: 'text', beat: 'backup.agent' })).toEqual({ isError: true, text: 'chapter "backup" has no scene to insert into' });
    expect(await tool({ kind: 'box', beat: 'tools.d4c', text: 'x' })).toEqual({ isError: true, text: 'params: only a text takes text' });
    expect(edits).toEqual([]);
  });

  it('says an element in the last chapter of its cut stays to the end', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const root = talk();
    const r = await appTool(root, 'talk_insert_element', claudeEdit(root))({ kind: 'box', beat: 'end.end' });
    expect(r.isError, r.text).toBe(false);
    expect(r.text.split('\n')[0]).toBe('Inserted #end-x-box-0000 (box) into #end at beat end.end, with a fade in there; it stays to the end of the talk.');
  });

  it('refuses a talk.json that does not load', async () => {
    const root = talk();
    fs.writeFileSync(path.join(root, 'talk.json'), '{');
    const r = await appTool(root, 'talk_insert_element', claudeEdit(root))({ kind: 'text', beat: 'tools.d4c' });
    expect(r).toEqual({ isError: true, text: 'talk.json cannot be loaded' });
    expect(edits).toEqual([]);
  });

  it('needs talk.edit, and summarizes its row', async () => {
    expect((await appTool(talk(), 'talk_insert_element')({ kind: 'box', beat: 'tools.d4c' })).isError).toBe(true);
    expect(summarize('mcp__talk__talk_insert_element', { kind: 'box', beat: 'tools.d4c' }, '/t')).toEqual({ summary: 'box at beat tools.d4c' });
  });
});

describe('editReport', () => {
  const r: EditResult = {
    inverse: { patches: [] } as never, changed: ['scenes/tools.html'], ok: true, assigned: 'c5-x1',
    holds: [{ index: 7, at: 31.5, beat: 'tools.rr', label: 'RR', chapter: 'tools' } as never],
    diagnostics: [{ severity: 'warning', code: 'W1', message: 'odd', beat: 'tools.rr' } as never, { severity: 'info', code: 'I1', message: 'fine' } as never],
  };

  it('reports assigned ids, the new hold and diagnostics', () => {
    expect(editReport('Inserted #c5-x1.', r, 'tools.rr')).toBe([
      'Inserted #c5-x1.', 'Changed: scenes/tools.html.', 'Assigned id: #c5-x1.', 'It is hold 7 at t = 31.5 s.',
      'Diagnostics (1):', 'warning W1: odd (tools.rr)',
    ].join('\n'));
  });
});
