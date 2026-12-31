// talk.element: elementInfo reads one element of the talk's scenes and the build steps that name it.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadTalk } from '@sage/core';
import { elementInfo } from '../src/build/elements.ts';
import { ErrorCode, RpcError, buildResultCheckers } from '../src/protocol.ts';
import { tempTalk } from './helpers.ts';

const EYE = '<div class="eyebrow" id="c5-eye" data-a style="position:absolute;left:120px;top:60px">Five repair techniques</div>';
const XBOX = '<div class="x-box" id="xb1" data-made="app"><span id="xb1-t">Hi</span><i></i></div>';

let cleanup = () => {};
afterEach(() => cleanup());

function talkWith(markup: string, builds: unknown[]) {
  const t = tempTalk();
  cleanup = t.cleanup;
  const scene = path.join(t.root, 'scenes/tools.html');
  fs.writeFileSync(scene, fs.readFileSync(scene, 'utf8').replace(EYE, `${EYE}\n    ${markup}`));
  const spinePath = path.join(t.root, 'talk.json');
  const spine = JSON.parse(fs.readFileSync(spinePath, 'utf8')) as { chapters: { id: string; beats: { id: string; builds?: unknown[] }[] }[] };
  const rr = spine.chapters.find((c) => c.id === 'tools')!.beats.find((b) => b.id === 'rr')!;
  rr.builds = builds;
  fs.writeFileSync(spinePath, JSON.stringify(spine, null, 2));
  return loadTalk(t.root);
}

const talkWithXBox = () => talkWith(XBOX, [{ sel: '#xb1', effect: 'in', t: 0 }, { sel: '#c5-eye', effect: 'in', t: 0 }, { sel: '#c5 #xb1-t', effect: 'show', t: 1 }]);
const step = (sel: string) => ({ sel, effect: 'in', t: 0 });

describe('elementInfo', () => {
  it('#c5-eye returns its scene, html and made null', () => {
    const t = tempTalk();
    cleanup = t.cleanup;
    const info = elementInfo(loadTalk(t.root), 'c5-eye');
    expect(info).toEqual({ scene: 'scenes/tools.html', root: 'c5', html: EYE, ids: ['c5-eye'], made: null, builds: [] });
    expect(buildResultCheckers['talk.element'](info)).toEqual([]);
  });

  it('an x-box with builds and made app', () => {
    const info = elementInfo(talkWithXBox(), 'xb1');
    expect(info).toEqual({
      scene: 'scenes/tools.html', root: 'c5', html: XBOX, ids: ['xb1', 'xb1-t'], made: 'app',
      builds: [
        { beat: 'tools.rr', index: 0, step: { sel: '#xb1', effect: 'in', t: 0 } },
        { beat: 'tools.rr', index: 2, step: { sel: '#c5 #xb1-t', effect: 'show', t: 1 } },
      ],
    });
    expect(buildResultCheckers['talk.element'](info)).toEqual([]);
  });

  it('an unknown id gives EditFailed no-element', () => {
    const t = tempTalk();
    cleanup = t.cleanup;
    let err: unknown;
    try { elementInfo(loadTalk(t.root), 'nope'); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(RpcError);
    expect(err).toMatchObject({ code: ErrorCode.EditFailed, data: { code: 'no-element' } });
  });

  it('returns descendant ids outside the param pattern and still passes the result checker', () => {
    const info = elementInfo(talkWith('<div id="xb"><span id="1st">a</span><b id="a.b">c</b></div>', []), 'xb');
    expect(info.ids).toEqual(['xb', '1st', 'a.b']);
    expect(buildResultCheckers['talk.element'](info)).toEqual([]);
  });

  it('reads #ids as CSS tokens: no prefix matches, no attribute strings, escapes decoded', () => {
    const sels = ['#xbé', '[data-k="#xb"]', 'a[href="#xb"]', '#xb.on', '#a\\.b', '#\\31 st', '#\\78 b'];
    const info = elementInfo(talkWith('<div id="xb"><span id="1st">a</span><b id="a.b">c</b></div>', sels.map(step)), 'xb');
    expect(info.builds.map((b) => b.index)).toEqual([3, 4, 5, 6]);
  });

  it('takes ids and builds from the source range, so foster-parented markup counts', () => {
    const info = elementInfo(talkWith('<table id="tb"><div id="fx">f</div><tr><td>1</td></tr></table>', [step('#fx')]), 'tb');
    expect(info.html).toContain('<div id="fx">');
    expect(info.ids).toEqual(['tb', 'fx']);
    expect(info.builds.map((b) => b.index)).toEqual([0]);
  });
});
