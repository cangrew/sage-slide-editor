// The safe-html allowlist: talk markup passes, anything that could run script is refused by name.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { sceneElements } from '../src/html.ts';
import { checkFragment } from '../src/safe-html.ts';
import { ISSTA } from './helpers.ts';

/** The outer HTML of the element with `id` in an issta26 scene. */
function isstaElement(scene: string, id: string): string {
  const text = fs.readFileSync(path.join(ISSTA, 'scenes', scene), 'utf8');
  const el = sceneElements(text).find((e) => e.id === id);
  if (!el) throw new Error(`no #${id} in ${scene}`);
  return text.slice(el.loc.startOffset, el.loc.endOffset);
}

const X_BOX = '<div class="x-box" id="b1" data-a data-made="claude" style="position:absolute;left:10px;top:20px;width:300px;height:200px;background:var(--panel);border:2px solid var(--line)"></div>';
const ARROW = '<svg class="x-arrow" id="a1" data-a data-made="app" data-head="end" viewBox="0 0 124 24" style="position:absolute;left:88px;top:188px;width:124px;height:24px;overflow:visible;color:var(--ink)">'
  + '<line class="shaft" x1="12" y1="12" x2="112" y2="12" stroke="currentColor" stroke-width="3"></line>'
  + '<path class="head" d="M112 12 L100 6 L100 18 Z" fill="currentColor"></path></svg>';

describe('checkFragment passes talk markup', () => {
  it('an issta26 card, an x-box and an A12.1 arrow pass', () => {
    expect(checkFragment(isstaElement('omt.html', 'fp1'), 'element')).toEqual({ ok: true });
    expect(checkFragment(X_BOX, 'element')).toEqual({ ok: true });
    expect(checkFragment(ARROW, 'element')).toEqual({ ok: true });
  });

  it('accepts assets paths, fragments and data images as URLs', () => {
    expect(checkFragment('<img src="assets/a.png" alt="">', 'element')).toEqual({ ok: true });
    expect(checkFragment('<svg><use href="#g1"></use></svg>', 'element')).toEqual({ ok: true });
    expect(checkFragment('<img src="data:image/png;base64,AAAA">', 'element')).toEqual({ ok: true });
  });

  it('accepts a plain svg file', () => {
    const svg = '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10"><rect width="10" height="10" fill="red"/></svg>';
    expect(checkFragment(svg, 'svg-file')).toEqual({ ok: true });
  });
});

describe('checkFragment refuses unsafe markup', () => {
  const cases: [string, string, string][] = [
    ['iframe', '<div><iframe></iframe></div>', '<iframe>'],
    ['object', '<object data="assets/x"></object>', '<object>'],
    ['embed', '<embed src="assets/x">', '<embed>'],
    ['style', '<div><style>p{}</style></div>', '<style>'],
    ['link', '<link rel="stylesheet" href="assets/x.css">', '<link>'],
    ['meta', '<meta http-equiv="refresh" content="0">', '<meta>'],
    ['srcdoc', '<div srcdoc="&lt;script&gt;"></div>', 'srcdoc'],
    ['foreignObject', '<svg><foreignObject><div></div></foreignObject></svg>', '<foreignObject>'],
    ['onload', '<img src="assets/a.png" onload="alert(1)">', 'onload'],
    ['xlink:href', '<svg><use xlink:href="javascript:alert(1)"></use></svg>', 'xlink:href'],
  ];
  for (const [name, html, offender] of cases) {
    it(`refuses ${name}`, () => {
      const r = checkFragment(html, 'element');
      expect(r).toMatchObject({ code: 'unsafe-html' });
      expect('detail' in r && r.detail).toContain(offender);
    });
  }

  it('refuses unsafe URLs and style values', () => {
    expect(checkFragment('<img src="https://x.test/a.png">', 'element')).toMatchObject({ code: 'unsafe-html' });
    expect(checkFragment('<img src="assets/../../etc/passwd">', 'element')).toMatchObject({ code: 'unsafe-html' });
    expect(checkFragment('<img src="data:image/svg+xml,<svg>">', 'element')).toMatchObject({ code: 'unsafe-html' });
    expect(checkFragment('<div style="background:url( JavaScript:alert(1))"></div>', 'element')).toMatchObject({ code: 'unsafe-html' });
    expect(checkFragment('<div style="width:expression(alert(1))"></div>', 'element')).toMatchObject({ code: 'unsafe-html' });
    expect(checkFragment('<div style="@import \'x\'"></div>', 'element')).toMatchObject({ code: 'unsafe-html' });
  });

  it('svg-file mode refuses a DOCTYPE with ENTITY', () => {
    const svg = '<?xml version="1.0"?>\n<!DOCTYPE svg [<!ENTITY lol "lol">]>\n<svg xmlns="http://www.w3.org/2000/svg"><text>&lol;</text></svg>';
    const r = checkFragment(svg, 'svg-file');
    expect(r).toMatchObject({ code: 'unsafe-html' });
    expect('detail' in r && r.detail).toContain('ENTITY');
  });

  it('svg-file mode refuses a DOCTYPE with an ATTLIST default', () => {
    const svg = '<!DOCTYPE svg [<!ATTLIST svg onload CDATA "alert(1)">]><svg xmlns="http://www.w3.org/2000/svg"></svg>';
    expect(checkFragment(svg, 'svg-file')).toEqual({ code: 'unsafe-html', detail: 'DOCTYPE' });
  });

  it('refuses an HTML-namespace title, whose RCDATA hides markup from parse5', () => {
    const nested = '<svg xmlns="http://www.w3.org/2000/svg"><title><title><script>alert(1)</script></title></title></svg>';
    const top = '<?x ?><title xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></title>';
    const img = '<title><img src=x onerror=alert(1)></title>';
    for (const mode of ['element', 'svg-file'] as const) {
      for (const html of [nested, top, img]) {
        expect(checkFragment(html, mode)).toEqual({ code: 'unsafe-html', detail: '<title>' });
      }
    }
  });
});
