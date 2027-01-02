// talk_element (F5.1): Claude reads one element through the same elementInfo as talk.element,
// plus the talkCues rows that animate it; editReport is the shared report of element and spine edits.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { editReport } from '../src/claude/element-tools.ts';
import type { FrameRenderer } from '../src/claude/frames.ts';
import { talkTools, type ToolContext } from '../src/claude/tools.ts';
import { spineToolBeat, summarize } from '../src/claude/translate.ts';
import { applyEdit, applyInverse } from '../src/edit.ts';
import type { EditParams, EditResult, Inverse } from '../src/protocol.ts';
import { tempTalk } from './helpers.ts';

const noFrames: FrameRenderer = { render: async () => ({ errors: [] }), close: async () => {} };
const fail = async (): Promise<never> => { throw new Error('not used'); };

let cleanup = () => {};
afterEach(() => cleanup());

function elementTool(root: string) {
  const ctx: ToolContext = {
    talkRoot: root, layout: fail, build: fail, materials: () => ({ dirs: [], entries: [] }) as never,
    app: { state: fail, goto: fail }, frames: noFrames,
  };
  const tool = talkTools(ctx).find((t) => t.name === 'talk_element')!;
  return async (id: string) => {
    const r = await tool.handler({ id });
    return { text: r.content.map((c) => c.text).join('\n'), isError: !!r.isError };
  };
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
