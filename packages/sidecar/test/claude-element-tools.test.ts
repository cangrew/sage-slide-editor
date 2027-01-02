// talk_element (F5.1): Claude reads one element through the same elementInfo as talk.element,
// plus the talkCues rows that animate it; editReport is the shared report of element and spine edits.
// talk_cues (F5.8): one beat's talkCues rows, each marked literal or locked.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { editReport } from '../src/claude/element-tools.ts';
import type { FrameRenderer } from '../src/claude/frames.ts';
import { talkTools, type ToolContext } from '../src/claude/tools.ts';
import { sageCore } from '../src/sage-core.ts';
import { summarize } from '../src/claude/translate.ts';
import type { EditResult } from '../src/protocol.ts';
import { tempTalk } from './helpers.ts';

const noFrames: FrameRenderer = { render: async () => ({ errors: [] }), close: async () => {} };
const fail = async (): Promise<never> => { throw new Error('not used'); };

let cleanup = () => {};
afterEach(() => cleanup());

function appTool(root: string, name: string) {
  const ctx: ToolContext = {
    talkRoot: root, layout: () => sageCore.layout({ root } as never), build: fail, materials: () => ({ dirs: [], entries: [] }) as never,
    app: { state: fail, goto: fail }, frames: noFrames,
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
