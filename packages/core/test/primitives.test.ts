// primitives.ts: the HTML templates for inserted text, box, ellipse and image elements.
import { describe, expect, it } from 'vitest';
import { sceneElements } from '../src/html.ts';
import { template, arrowParts, readArrow, ARROW_HEADS, PRIMITIVE_KINDS, type PrimitiveKind } from '../src/primitives.ts';
import { checkFragment } from '../src/safe-html.ts';

const box = { x: 120, y: 80, w: 320, h: 180 };

const roots = (html: string) => sceneElements(html).filter((e) => e.parent === -1);

describe('template', () => {
  it.each(PRIMITIVE_KINDS)('%s parses into one root carrying its id, class, data-a and data-made', (kind: PrimitiveKind) => {
    const html = template(kind, { id: `new-${kind}`, box, text: 'Hi', src: 'assets/a.png' });
    const r = roots(html);
    expect(r).toHaveLength(1);
    expect(r[0]!.id).toBe(`new-${kind}`);
    expect(r[0]!.attrs.get('class')).toBe(`x-${kind}`);
    expect(r[0]!.attrs.has('data-a')).toBe(true);
    expect(r[0]!.attrs.get('data-made')).toBe('app');
    expect(r[0]!.attrs.get('style')).toContain('position:absolute;left:120px;top:80px;width:320px;height:180px');
  });

  it('box and ellipse use the theme panel and line variables', () => {
    for (const kind of ['box', 'ellipse'] as const) {
      const style = roots(template(kind, { id: 'b', box }))[0]!.attrs.get('style')!;
      expect(style).toContain('var(--panel)');
      expect(style).toContain('var(--line)');
    }
    expect(template('ellipse', { id: 'e', box })).toContain('border-radius:50%');
  });

  it('an image is an img with object-fit contain and an empty alt by default', () => {
    const el = roots(template('image', { id: 'i', box, src: 'assets/a.png' }))[0]!;
    expect(el.tag).toBe('img');
    expect(el.attrs.get('alt')).toBe('');
    expect(el.attrs.get('src')).toBe('assets/a.png');
    expect(el.attrs.get('style')).toMatch(/;object-fit:contain$/);
  });

  it("made 'claude' writes data-made=\"claude\"", () => {
    expect(template('text', { id: 't', box, text: 'x', made: 'claude' })).toContain('data-made="claude"');
  });

  it('an unknown made, kind or a non-finite box throws', () => {
    expect(() => template('box', { id: 'b', box, made: 'bot' as never })).toThrow(/made/);
    expect(() => template('star' as never, { id: 'b', box })).toThrow(/kind/);
    expect(() => template('box', { id: 'b', box: { ...box, w: Number.NaN } })).toThrow(/box/);
    expect(() => template('image', { id: 'i', box })).toThrow(/src/);
  });

  it('escapes text, src, alt and id', () => {
    const t = template('text', { id: 't"x', box, text: '<script>a & "b"</script>' });
    expect(t).not.toContain('<script>');
    expect(t).toContain('&lt;script&gt;a &amp; "b"&lt;/script&gt;');
    expect(roots(t)[0]!.id).toBe('t"x');
    const img = template('image', { id: 'i', box, src: 'assets/a.png" onerror="x', alt: '"><b>' });
    const el = roots(img)[0]!;
    expect(el.attrs.has('onerror')).toBe(false);
    expect(el.attrs.get('src')).toBe('assets/a.png" onerror="x');
    expect(el.attrs.get('alt')).toBe('"><b>');
    expect(sceneElements(img)).toHaveLength(1);
  });

  it.each([
    'javascript:alert(1)',
    ' JaVaScRiPt:alert(1)',
    'vbscript:x',
    'data:text/html,<script>alert(1)</script>',
    'data:image/svg+xml,<svg onload=x>',
    'https://evil.example/track.png',
    '//evil.example/a.png',
    '/etc/passwd',
    '\\\\evil\\share\\a.png',
    'assets\\a.png',
    'assets/../../../../etc/passwd',
    'assets/%2e%2E/x.png',
    'assets/a\tb.png',
    '\u0001assets/a.png',
    'a.png',
  ])('an image src of %j is refused', (src) => {
    expect(() => template('image', { id: 'i', box, src })).toThrow(/src/);
  });

  it.each(['assets/fig.png', 'assets/sub/a b.png?v=1', 'data:image/png;base64,AAAA', 'DATA:image/webp,x'])(
    'an image src of %j is accepted',
    (src) => {
      expect(roots(template('image', { id: 'i', box, src }))[0]!.attrs.get('src')).toBe(src);
    },
  );

  it('a negative or out of range box throws, and a zero size is allowed', () => {
    for (const bad of [{ w: -5 }, { h: -1 }, { y: 1e21 }, { x: -1e7 }, { w: Infinity }]) {
      expect(() => template('text', { id: 't', box: { ...box, ...bad } })).toThrow(/box/);
    }
    expect(template('box', { id: 'b', box: { x: 0, y: 0, w: 0, h: 0 } })).toContain('width:0px;height:0px');
  });

  it('an empty, whitespace or non-string id, or a non-string text, src or alt throws', () => {
    for (const id of ['', 'a b', ' a', 'a\n', 5]) {
      expect(() => template('text', { id: id as never, box })).toThrow(/primitive id/);
    }
    expect(() => template('text', { id: 't', box, text: 42 as never })).toThrow(/primitive text/);
    expect(() => template('image', { id: 'i', box, src: 7 as never })).toThrow(/primitive src/);
    expect(() => template('image', { id: 'i', box, src: 'assets/a.png', alt: 42 as never })).toThrow(/primitive alt/);
  });

  it('matches the snapshots', () => {
    expect(PRIMITIVE_KINDS.map((kind) => template(kind, { id: `s-${kind}`, box, text: 'Label', src: 'assets/fig.png', alt: 'A figure' })))
      .toMatchSnapshot();
  });
});

describe('arrow', () => {
  const ok = (html: string) => expect(checkFragment(html, 'element')).toEqual({ ok: true });

  it('a horizontal arrow is padded by max(3 x width, 12) and has one head at to', () => {
    const p = arrowParts({ x: 200, y: 300 }, { x: 600, y: 300 }, { head: 'end', width: 2 });
    expect(p.box).toEqual({ x: 188, y: 288, w: 424, h: 24 });
    expect(p.viewBox).toBe('0 0 424 24');
    expect(p.inner).toContain('<line class="shaft" x1="12" y1="12" x2="402"');
    expect(p.inner.match(/class="head"/g)).toHaveLength(1);
    expect(p.inner).toContain('d="M412 12 L');
  });

  it('a vertical arrow pads by 3 x width when that is larger', () => {
    const p = arrowParts({ x: 50, y: 400 }, { x: 50, y: 100 }, { head: 'end', width: 6 });
    expect(p.box).toEqual({ x: 32, y: 82, w: 36, h: 336 });
    expect(p.inner).toContain('d="M18 18 L');
  });

  it('a diagonal arrow keeps both endpoints inside its box', () => {
    const p = arrowParts({ x: 0, y: 0 }, { x: 300, y: 400 }, { head: 'both', width: 2 });
    expect(p.box).toEqual({ x: -12, y: -12, w: 324, h: 424 });
    expect(p.inner.match(/class="head"/g)).toHaveLength(2);
    expect(p.inner).toContain('d="M312 412 L');
    expect(p.inner).toContain('d="M12 12 L');
  });

  it('head none is a line with no head path', () => {
    const p = arrowParts({ x: 10, y: 10 }, { x: 90, y: 10 }, { head: 'none', width: 2 });
    expect(p.inner).not.toContain('head');
    expect(p.inner).toContain('x1="12" y1="12" x2="92" y2="12"');
  });

  it('a zero-length arrow, a bad head, width or point is refused', () => {
    expect(() => arrowParts({ x: 5, y: 5 }, { x: 5, y: 5 }, { head: 'end', width: 2 })).toThrow(/zero length/);
    expect(() => arrowParts({ x: 0, y: 0 }, { x: 5, y: 5 }, { head: 'up' as never, width: 2 })).toThrow(/head/);
    expect(() => arrowParts({ x: 0, y: 0 }, { x: 5, y: 5 }, { head: 'end', width: 0 })).toThrow(/width/);
    expect(() => arrowParts({ x: Number.NaN, y: 0 }, { x: 5, y: 5 }, { head: 'end', width: 2 })).toThrow(/point/);
  });

  it('template writes one x-arrow svg root with data-head, viewBox and currentColor paint', () => {
    const html = template('arrow', { id: 'a1', from: { x: 200, y: 300 }, to: { x: 600, y: 300 } });
    const r = roots(html);
    expect(r).toHaveLength(1);
    expect(r[0]!.tag).toBe('svg');
    expect(r[0]!.attrs.get('class')).toBe('x-arrow');
    expect(r[0]!.attrs.has('data-a')).toBe(true);
    expect(r[0]!.attrs.get('data-made')).toBe('app');
    expect(r[0]!.attrs.get('data-head')).toBe('end');
    expect(r[0]!.attrs.get('viewBox')).toBe('0 0 424 24');
    expect(r[0]!.attrs.get('style')).toBe('position:absolute;left:188px;top:288px;width:424px;height:24px;overflow:visible;color:var(--ink)');
    expect(html).toContain('stroke="currentColor"');
    expect(html).toContain('fill="currentColor"');
  });

  it.each(ARROW_HEADS)('template and readArrow round-trip with head %s, and the markup is safe', (head) => {
    const spec = { from: { x: 10.5, y: 700 }, to: { x: 420, y: 33.25 }, head, width: 3 };
    const html = template('arrow', { id: 'a', made: 'claude', ...spec });
    ok(html);
    expect(readArrow(html)).toEqual(spec);
  });

  it('readArrow recovers the rounded spec from points finer than hundredths', () => {
    const html = template('arrow', { id: 'a', from: { x: 0.123, y: 0 }, to: { x: 100.456, y: 7.891 } });
    ok(html);
    expect(readArrow(html)).toEqual({ from: { x: 0.12, y: 0 }, to: { x: 100.46, y: 7.89 }, head: 'end', width: 2 });
  });

  it('readArrow follows a moved left and top', () => {
    const html = template('arrow', { id: 'a', from: { x: 200, y: 300 }, to: { x: 600, y: 300 } });
    const moved = html.replace('left:188px;top:288px', 'left:288px;top:188px');
    expect(readArrow(moved)).toEqual({ from: { x: 300, y: 200 }, to: { x: 700, y: 200 }, head: 'end', width: 2 });
  });

  it('readArrow returns null for a hand-edited inside or a non-arrow', () => {
    const html = template('arrow', { id: 'a', from: { x: 0, y: 0 }, to: { x: 100, y: 50 } });
    expect(readArrow(html.replace('</svg>', '<circle r="3"/></svg>'))).toBeNull();
    expect(readArrow(html.replace('fill="currentColor"', 'fill="red"'))).toBeNull();
    expect(readArrow(html.replace('data-head="end"', 'data-head="both"'))).toBeNull();
    expect(readArrow(template('box', { id: 'b', box }))).toBeNull();
  });

  it('matches the arrow snapshots', () => {
    expect(ARROW_HEADS.map((head) => template('arrow', { id: `s-${head}`, from: { x: 100, y: 100 }, to: { x: 400, y: 250 }, head })))
      .toMatchSnapshot();
  });
});
