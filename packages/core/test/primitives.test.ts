// primitives.ts: the HTML templates for inserted text, box, ellipse and image elements.
import { describe, expect, it } from 'vitest';
import { sceneElements } from '../src/html.ts';
import { template, PRIMITIVE_KINDS, type PrimitiveKind } from '../src/primitives.ts';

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
