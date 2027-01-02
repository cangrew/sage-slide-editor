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
        // svg-file mode refuses the <?x ?> processing instruction before it reaches the tree.
        const detail = mode === 'svg-file' && html === top ? 'processing instruction' : '<title>';
        expect(checkFragment(html, mode)).toEqual({ code: 'unsafe-html', detail });
      }
    }
  });

  it('refuses <body>, <html>, <head> and <frameset> start tags that parse5 drops from a fragment', () => {
    const stray: [string, string][] = [
      ['<div class="x-box" id="b1"><body onload="alert(1)"></div>', '<body>'],
      ['<div><html onmouseover="alert(2)"></div>', '<html>'],
      ['<head onload=x>', '<head>'],
      ['<frameset onload=x>', '<frameset>'],
      ['<BODY onload=x>', '<body>'],
    ];
    for (const mode of ['element', 'svg-file'] as const) {
      for (const [html, detail] of stray) expect(checkFragment(html, mode)).toEqual({ code: 'unsafe-html', detail });
    }
    const xhtmlBody = '<svg xmlns="http://www.w3.org/2000/svg"><body xmlns="http://www.w3.org/1999/xhtml" onload="alert(1)"/></svg>';
    expect(checkFragment(xhtmlBody, 'svg-file')).toEqual({ code: 'unsafe-html', detail: '<body>' });
  });

  it('checks the attributes of table parts that parse5 drops outside a table', () => {
    expect(checkFragment('<td onclick="alert(1)">x</td>', 'element')).toEqual({
      code: 'unsafe-html', detail: 'attribute onclick on <td>',
    });
  });

  it('refuses deep nesting instead of throwing', () => {
    expect(checkFragment('<div>'.repeat(10000), 'element')).toEqual({ code: 'unsafe-html', detail: 'nesting too deep' });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg">${'<g>'.repeat(10000)}</svg>`;
    expect(checkFragment(svg, 'svg-file')).toEqual({ code: 'unsafe-html', detail: 'nesting too deep' });
  });

  it('svg-file mode refuses an xml-stylesheet processing instruction', () => {
    const svg = '<?xml version="1.0"?>\n<?xml-stylesheet type="text/xsl" href="data:text/xml,x"?><svg xmlns="http://www.w3.org/2000/svg"/>';
    expect(checkFragment(svg, 'svg-file')).toEqual({ code: 'unsafe-html', detail: 'processing instruction' });
  });

  it('refuses off-talk url() targets in paint attributes and styles', () => {
    const r1 = checkFragment('<svg><rect fill="url(https://evil.example/x.svg#a)"></rect></svg>', 'element');
    expect(r1).toEqual({ code: 'unsafe-html', detail: 'fill with url(https://evil.example/x.svg#a) on <rect>' });
    expect(checkFragment('<svg><rect mask="url(https://e/x)"></rect></svg>', 'element')).toMatchObject({ code: 'unsafe-html' });
    const r2 = checkFragment('<div style="background:url(\'https://evil.example/t.png\')"></div>', 'element');
    expect(r2).toEqual({ code: 'unsafe-html', detail: 'style with url(https://evil.example/t.png) on <div>' });
    expect(checkFragment('<div style="background:URL(https://e/t.png"></div>', 'element')).toMatchObject({ code: 'unsafe-html' });
    expect(checkFragment('<div style="background:image-set(\'https://e/t.png\' 1x)"></div>', 'element')).toMatchObject({ code: 'unsafe-html' });
  });

  it('refuses CSS escapes and image-set() in paint attributes, as in style', () => {
    expect(checkFragment('<svg><rect fill="\\75rl(https://evil.example/#a)"></rect></svg>', 'element')).toEqual({ code: 'unsafe-html', detail: 'fill with a CSS escape on <rect>' });
    expect(checkFragment('<svg><rect stroke="u\\rl(https://e/#a)"></rect></svg>', 'element')).toMatchObject({ code: 'unsafe-html' });
    expect(checkFragment('<svg><rect mask="image-set(&quot;https://e/x.png&quot;)"></rect></svg>', 'element')).toMatchObject({ code: 'unsafe-html' });
  });

  it('refuses a CSS comment marker, which a quoted url can use to hide a remote url()', () => {
    const style = 'background:url(&quot;assets/a/*&quot;),url(https://evil.example/x),url(&quot;*/&quot;)';
    expect(checkFragment(`<div style="${style}"></div>`, 'element')).toEqual({ code: 'unsafe-html', detail: 'style with a CSS comment on <div>' });
    expect(checkFragment(`<svg xmlns="http://www.w3.org/2000/svg"><rect style="${style}"/></svg>`, 'svg-file')).toMatchObject({ code: 'unsafe-html' });
  });

  it('accepts url() targets that are fragments or assets', () => {
    const ok = '<svg><rect fill="url(#g1)" clip-path="url( \'#c\' )"></rect></svg><div style="background:url(assets/bg.png)"></div>';
    expect(checkFragment(ok, 'element')).toEqual({ ok: true });
  });
});
