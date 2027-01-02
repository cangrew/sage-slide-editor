// talk_element (F5.1): Claude reads one element through the same elementInfo as talk.element,
// plus the talkCues rows that animate it; editReport is the shared report of element and spine edits.
// talk_cues (F5.8): one beat's talkCues rows, each marked literal or locked.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadTalk, validateTalk } from '@sage/core';
import { compose } from '../src/build/compose.ts';
import { editReport } from '../src/claude/element-tools.ts';
import type { FrameRenderer } from '../src/claude/frames.ts';
import { talkTools, type ToolContext } from '../src/claude/tools.ts';
import { sageCore } from '../src/sage-core.ts';
import { spineToolBeat, summarize } from '../src/claude/translate.ts';
import { applyEdit, applyInverse } from '../src/edit.ts';
import type { EditParams, EditResult, Inverse } from '../src/protocol.ts';
import { tempTalk } from './helpers.ts';

const noFrames: FrameRenderer = { render: async () => ({ errors: [] }), close: async () => {} };
const fail = async (): Promise<never> => { throw new Error('not used'); };

let cleanup = () => {};
afterEach(() => cleanup());

function appTool(root: string, name: string, edit?: ToolContext['edit']) {
  const ctx: ToolContext = {
    talkRoot: root, layout: () => sageCore.layout({ root } as never), build: fail, materials: () => ({ dirs: [], entries: [] }) as never,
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

/** A temp talk whose tools chapter names motion file ../outside.js, a copy of beats/tools.js. */
function outsideMotion() {
  const root = talk();
  const spinePath = path.join(root, 'talk.json');
  const spine = JSON.parse(fs.readFileSync(spinePath, 'utf8')) as { chapters: { id: string; motion?: string }[] };
  const chapters = spine.chapters.map((c) => (c.id === 'tools' ? { ...c, motion: '../outside.js' } : c));
  fs.writeFileSync(spinePath, JSON.stringify({ ...spine, chapters }, null, 2));
  fs.copyFileSync(path.join(root, 'beats/tools.js'), path.join(root, '../outside.js'));
  return root;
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

/** talk_delete_element over a ToolContext whose edit applies in process as Claude, keeping each inverse. */
function deleteTool(root: string) {
  const inverses: Inverse[] = [];
  const edit = async (p: EditParams): Promise<EditResult> => {
    const a = applyEdit(root, null, p, 'claude');
    inverses.push(a.inverse);
    return { inverse: a.inverse, changed: a.changed, ok: true, diagnostics: [] };
  };
  const ctx = { talkRoot: root, edit } as unknown as ToolContext;
  const tool = talkTools(ctx).find((t) => t.name === 'talk_delete_element')!;
  const call = async (id: string) => {
    const r = await tool.handler({ id });
    return { text: r.content.map((c) => c.text).join('\n'), isError: !!r.isError };
  };
  return { call, inverses };
}

describe('talk_delete_element', () => {
  const read = (root: string, f: string) => fs.readFileSync(path.join(root, f), 'utf8');
  const FILES = ['talk.json', 'scenes/tools.html'];

  it('delete then applyInverse is identical', async () => {
    const root = talk();
    const original = FILES.map((f) => read(root, f));
    const { call, inverses } = deleteTool(root);
    const r = await call('#c5-eye');
    expect(r.isError, r.text).toBe(false);
    expect(read(root, 'scenes/tools.html')).not.toContain('id="c5-eye"');
    expect(inverses).toHaveLength(1);
    applyInverse(root, null, inverses[0]!);
    expect(FILES.map((f) => read(root, f))).toEqual(original);
  });

  it('lists the remaining JS refs and the affected beats, and names a beat for the canvas', async () => {
    const r = await deleteTool(talk()).call('c5-eye');
    expect(r.text.split('\n', 2).join('\n')).toBe('Deleted #c5-eye at beat tools.rr.\n2 JS refs remain.');
    expect(spineToolBeat(r.text)).toBe('tools.rr');
    expect(r.text).toContain('Affected beats: tools.rr, results.rq1, tools.ntr, tools.d4c, tools.cr, tools.oh, tools.pipeline.');
    expect(r.text).toMatch(/\ntools\.rr\tbeats\/tools\.js@\d+-\d+\tin #c5-eye\n/);
    expect(r.text).toMatch(/\nresults\.rq1\tbeats\/results\.js@\d+-\d+\tout [^\n]*\n/);
    expect(r.text).toContain('Changed: scenes/tools.html.');
  });

  it('a build step naming it goes too, the head names its beat, and applyInverse restores both files', async () => {
    const root = talk();
    applyEdit(root, null, { op: 'setBuilds', args: { ref: 'tools.d4c', builds: [{ sel: '#c5-eye', preset: 'fade', t: 0 }] } });
    const original = FILES.map((f) => read(root, f));
    const { call, inverses } = deleteTool(root);
    const r = await call('c5-eye');
    expect(r.text.split('\n', 2).join('\n')).toBe('Deleted #c5-eye at beat tools.d4c.\n2 JS refs remain.');
    expect(r.text).toContain('Changed: scenes/tools.html, talk.json.');
    expect(read(root, 'talk.json')).not.toContain('#c5-eye');
    applyInverse(root, null, inverses[0]!);
    expect(FILES.map((f) => read(root, f))).toEqual(original);
  });

  it('an address delete names its scene\'s beats and lists the build steps it leaves', async () => {
    const root = talk();
    applyEdit(root, null, { op: 'setBuilds', args: { ref: 'tools.d4c', builds: [{ sel: '#tin .issue', preset: 'fade', t: 0 }] } });
    const r = await deleteTool(root).call('tin>div.issue');
    expect(r.isError, r.text).toBe(false);
    expect(r.text.split('\n', 2).join('\n')).toBe('Deleted tin>div.issue at beat tools.d4c.\nNo JS refs remain.');
    expect(spineToolBeat(r.text)).toBe('tools.d4c');
    expect(r.text).toContain('Affected beats: tools.d4c, tools.rr, tools.ntr, tools.cr, tools.oh, tools.pipeline.');
    expect(r.text).toContain('Build steps that may still name it (edit them out):\ntools.d4c\tstep 0\t#tin .issue\n');
    expect(r.text).toContain('Changed: scenes/tools.html.');
  });

  it('an element with no builds or JS still names the first beat of its chapter', async () => {
    const r = await deleteTool(talk()).call('tin>h4');
    expect(r.isError, r.text).toBe(false);
    expect(spineToolBeat(r.text)).toBe('tools.rr');
    expect(r.text).toContain('Affected beats: tools.rr, tools.ntr, tools.d4c, tools.cr, tools.oh, tools.pipeline.');
  });

  it('keeps the warnings of every affected beat', async () => {
    const root = talk();
    const edit = async (p: EditParams): Promise<EditResult> => ({
      inverse: applyEdit(root, null, p, 'claude').inverse, changed: ['scenes/tools.html'], ok: true,
      diagnostics: [{ severity: 'warning', code: 'W1', message: 'no match', beat: 'results.rq1' } as never],
    });
    const tool = talkTools({ talkRoot: root, edit } as unknown as ToolContext).find((t) => t.name === 'talk_delete_element')!;
    const r = await tool.handler({ id: 'c5-eye' });
    expect(r.content.map((c) => c.text).join('\n')).toContain('warning W1: no match (results.rq1)');
  });

  it('caps the JS ref rows', async () => {
    const root = talk();
    const js = path.join(root, 'beats/tools.js');
    const call = "  B.in('#c5-eye', 0.4, { dur: 0.8, y: 14 });\n";
    fs.writeFileSync(js, read(root, 'beats/tools.js').replace(call, call.repeat(30)));
    const r = await deleteTool(root).call('c5-eye');
    expect(r.text.split('\n', 2).join('\n')).toBe('Deleted #c5-eye at beat tools.rr.\n31 JS refs remain.');
    expect(r.text.match(/\tbeats\/\w+\.js@/g)).toHaveLength(20);
    expect(r.text).toContain('(11 more)');
  });

  it('an unknown id', async () => {
    const root = talk();
    const original = FILES.map((f) => read(root, f));
    const { call, inverses } = deleteTool(root);
    expect(await call('nope')).toEqual({ isError: true, text: expect.stringMatching(/^no element #nope/) });
    expect(await call('1a')).toEqual({ isError: true, text: expect.stringMatching(/^id: expected an element id or address/) });
    expect(inverses).toEqual([]);
    expect(FILES.map((f) => read(root, f))).toEqual(original);
  });

  it('summarizes its row as the element id', () => {
    expect(summarize('mcp__talk__talk_delete_element', { id: 'c5-eye' }, '/t')).toEqual({ summary: '#c5-eye' });
    expect(summarize('mcp__talk__talk_delete_element', { id: '#c5-eye' }, '/t')).toEqual({ summary: '#c5-eye' });
    expect(summarize('mcp__talk__talk_delete_element', { id: 'tin>div.issue' }, '/t')).toEqual({ summary: 'tin>div.issue' });
    expect(summarize('mcp__talk__talk_element', { id: '#c5-eye' }, '/t')).toEqual({ summary: '#c5-eye' });
  });
});

/** A temp talk whose tools.rr body gets `js` appended and whose builds become `builds`. */
function rrWith(js: string, builds?: unknown[]) {
  const root = talk();
  const motion = path.join(root, 'beats/tools.js');
  fs.writeFileSync(motion, fs.readFileSync(motion, 'utf8').replace('  B.lib.tools.tool(B, 0, 1.2);\n', `  B.lib.tools.tool(B, 0, 1.2);\n${js}`));
  if (builds) {
    const spinePath = path.join(root, 'talk.json');
    const spine = JSON.parse(fs.readFileSync(spinePath, 'utf8')) as { chapters: { id: string; beats: { id: string; builds?: unknown[] }[] }[] };
    const chapters = spine.chapters.map((c) => (c.id !== 'tools' ? c : { ...c, beats: c.beats.map((b) => (b.id === 'rr' ? { ...b, builds } : b)) }));
    fs.writeFileSync(spinePath, JSON.stringify({ ...spine, chapters }, null, 2));
  }
  return root;
}

describe('talk_cues', () => {
  it('lists one beat\'s rows, marking literal and locked ones', async () => {
    const r = await appTool(talk(), 'talk_cues')({ beat: 'rr' });
    expect(r.isError, r.text).toBe(false);
    const lines = r.text.split('\n');
    expect(lines[0]).toMatch(/^Motion rows of tools\.rr \("[^"]+", hold \d+\): \d+\. Columns: literal, locked or build, origin and method, beat time, source, editable fields or lock\.$/);
    expect(lines).toContainEqual(expect.stringMatching(/^literal\tjs in #c5-eye\t0\.4\.\.1\.2 s\tbeats\/tools\.js@\d+-\d+\teditable: t, method, dur[^\t]*$/));
    expect(lines).toContainEqual(expect.stringMatching(/^locked\tjs [^\t]+\t[^\t]+\tbeats\/tools\.js@\d+-\d+\thelper$/));
    expect(lines.slice(1).every((l) => /^(literal|locked|build)\t/.test(l))).toBe(true);
    expect(r.text).not.toContain('tools.ntr');
  });

  it('leaves out rows of a motion file outside the talk, as talk.cues does', async () => {
    const root = outsideMotion();
    const r = await appTool(root, 'talk_cues')({ beat: 'rr' });
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toMatch(/^Motion rows of tools\.rr \("[^"]+", hold \d+\): 0\.$/);
    const e = await elementTool(root)('c5-eye');
    expect(e.isError, e.text).toBe(false);
    expect(e.text).not.toContain('outside.js');
    expect(e.text).not.toContain('tools.rr');
  });

  it('escapes a selector\'s tabs and line breaks so it cannot forge a row', async () => {
    const root = rrWith("  B.in('#c5-eye\\nliteral\\tjs in #forged\\t0..1 s\\tbeats/x.js@1-2\\teditable: t', 0.5, { dur: 1 });\n");
    const r = await appTool(root, 'talk_cues')({ beat: 'rr' });
    expect(r.isError, r.text).toBe(false);
    const lines = r.text.split('\n');
    expect(lines).toHaveLength(Number(/\): (\d+)\./.exec(lines[0]!)![1]) + 1);
    expect(r.text).toContain('js in #c5-eye\\nliteral\\tjs in #forged\\t0..1 s');
    expect(lines.some((l) => l.startsWith('literal\tjs in #forged'))).toBe(false);
  });

  it('marks a build step build, not literal', async () => {
    const r = await appTool(rrWith('', [{ sel: '#c5-eye', effect: 'in', t: 0 }]), 'talk_cues')({ beat: 'rr' });
    expect(r.isError, r.text).toBe(false);
    expect(r.text.split('\n')).toContainEqual(expect.stringMatching(/^build\tbuild 0 \S+ #c5-eye\t[^\t]+\ttalk\.json builds\tedit with talk_builds$/));
    expect(r.text).not.toMatch(/^literal\tbuild/m);
  });

  it('caps the rows it lists', async () => {
    const r = await appTool(rrWith("  B.in('#tin', 0, { dur: 1 });\n".repeat(250)), 'talk_cues')({ beat: 'rr' });
    expect(r.isError, r.text).toBe(false);
    const lines = r.text.split('\n');
    const n = Number(/\): (\d+)\./.exec(lines[0]!)![1]);
    expect(n).toBeGreaterThan(250);
    expect(lines).toHaveLength(202);
    expect(lines[201]).toBe(`... ${n - 200} more rows; Read the motion file for the rest.`);
  });

  it('an unknown beat', async () => {
    expect(await appTool(talk(), 'talk_cues')({ beat: 'nope' })).toEqual({ isError: true, text: 'no beat matches "nope". Call talk_layout for the list.' });
  });

  it('summarizes its row as the beat', () => {
    expect(summarize('mcp__talk__talk_cues', { beat: 'tools.rr' }, '/t')).toEqual({ summary: 'tools.rr' });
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
