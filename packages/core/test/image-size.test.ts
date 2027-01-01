// image-size: natural size and type sniffing for the image formats assets.add accepts.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { imageSize, sniff } from '../src/image-size.ts';
import { ISSTA } from './helpers.ts';

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...Buffer.from(p, 'latin1')] : p)));
const be32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const be16 = (n: number) => [n >>> 8, n & 255];
const le16 = (n: number) => [n & 255, n >>> 8];
const le24 = (n: number) => [n & 255, (n >>> 8) & 255, n >>> 16];

const png = (w: number, h: number) =>
  bytes([0x89], 'PNG\r\n\x1a\n', be32(13), 'IHDR', be32(w), be32(h), [8, 6, 0, 0, 0], be32(0));
const jpeg = (sof: number, w: number, h: number) =>
  bytes([0xff, 0xd8], [0xff, 0xe0], be16(6), 'JFIF', [0xff, sof], be16(11), [8], be16(h), be16(w), [1, 1, 0x11, 0], [0xff, 0xd9]);
const gif = (w: number, h: number) => bytes('GIF89a', le16(w), le16(h), [0, 0, 0]);
const riff = (chunk: string, body: number[]) => bytes('RIFF', [0, 0, 0, 0], 'WEBP', chunk, [body.length, 0, 0, 0], body);
const svg = (s: string) => new TextEncoder().encode(s);

describe('sniff', () => {
  it('names each supported type from its magic bytes', () => {
    expect(sniff(png(1, 1))).toBe('png');
    expect(sniff(jpeg(0xc0, 1, 1))).toBe('jpeg');
    expect(sniff(gif(1, 1))).toBe('gif');
    expect(sniff(riff('VP8X', [0, 0, 0, 0, ...le24(0), ...le24(0)]))).toBe('webp');
    expect(sniff(svg('<?xml version="1.0"?>\n<!-- c --><svg width="1" height="1"/>'))).toBe('svg');
  });
  it('gives null for anything else', () => {
    expect(sniff(bytes('hello world'))).toBeNull();
    expect(sniff(new Uint8Array(0))).toBeNull();
    expect(sniff(svg('<html><svg/></html>'))).toBeNull();
    expect(sniff(svg('<!-- never closed <svg/>'))).toBeNull();
  });
  it('scans a long run of comments in linear time', () => {
    const start = performance.now();
    expect(sniff(svg(`${'<!---->'.repeat(2000)}x`))).toBeNull();
    expect(sniff(svg(`${'<!---->'.repeat(500)}<svg/>`))).toBe('svg');
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe('imageSize on hand-built buffers', () => {
  it('reads PNG IHDR', () => expect(imageSize(png(640, 480), 'png')).toEqual({ width: 640, height: 480 }));
  it('reads JPEG SOF0, SOF1 and SOF2 past other segments', () => {
    for (const sof of [0xc0, 0xc1, 0xc2]) expect(imageSize(jpeg(sof, 800, 600), 'jpg')).toEqual({ width: 800, height: 600 });
    expect(imageSize(jpeg(0xc3, 800, 600), 'jpeg')).toBeNull();
  });
  it('reads GIF logical screen size', () => expect(imageSize(gif(300, 200), 'gif')).toEqual({ width: 300, height: 200 }));
  it('reads WebP VP8, VP8L and VP8X', () => {
    const vp8 = [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(400), ...le16(300)];
    expect(imageSize(riff('VP8 ', vp8), 'webp')).toEqual({ width: 400, height: 300 });
    const bits = (400 - 1) | ((300 - 1) << 14);
    expect(imageSize(riff('VP8L', [0x2f, bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, bits >>> 24]), 'webp'))
      .toEqual({ width: 400, height: 300 });
    expect(imageSize(riff('VP8X', [0, 0, 0, 0, ...le24(399), ...le24(299)]), 'webp')).toEqual({ width: 400, height: 300 });
  });
  it('reads SVG width and height, else the viewBox', () => {
    expect(imageSize(svg('<svg xmlns="x" width="120px" height="80"></svg>'), 'svg')).toEqual({ width: 120, height: 80 });
    expect(imageSize(svg('<svg viewBox="0 0 33 21.5"/>'), 'svg')).toEqual({ width: 33, height: 21.5 });
    expect(imageSize(svg('<svg width="100%" height="100%" viewBox="0,0,10,20"/>'), 'svg')).toEqual({ width: 10, height: 20 });
    expect(imageSize(svg('<svg/>'), 'svg')).toBeNull();
  });
  it('reads the root svg, not one inside a leading comment', () => {
    const doc = '<?xml version="1.0"?><!-- <svg width="1" height="1"> --><!DOCTYPE svg><svg width="50" height="60"/>';
    expect(imageSize(svg(doc), 'svg')).toEqual({ width: 50, height: 60 });
  });
  it('gives null for truncated buffers', () => {
    expect(imageSize(png(1, 1).slice(0, 20), 'png')).toBeNull();
    expect(imageSize(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 6]), 'jpg')).toBeNull();
    expect(imageSize(riff('VP8 ', [0, 0, 0, 0, 0, 0]), 'webp')).toBeNull();
  });
});

describe('imageSize on the issta26 assets', () => {
  const read = (name: string) => new Uint8Array(fs.readFileSync(path.join(ISSTA, 'assets', name)));
  it('sizes sage.png, sparsh.jpeg (progressive) and ucf.png', () => {
    expect(imageSize(read('sage.png'), 'png')).toEqual({ width: 1200, height: 259 });
    expect(imageSize(read('sparsh.jpeg'), 'jpeg')).toEqual({ width: 800, height: 800 });
    expect(imageSize(read('ucf.png'), 'PNG')).toEqual({ width: 192, height: 192 });
    expect(imageSize(read('qr-paper.svg'), 'svg')).toEqual({ width: 33, height: 33 });
  });
});

describe('type mismatch', () => {
  it('gives null when the bytes disagree with the extension', () => {
    expect(imageSize(png(10, 10), 'jpg')).toBeNull();
    expect(imageSize(jpeg(0xc0, 10, 10), 'png')).toBeNull();
    expect(imageSize(gif(10, 10), 'webp')).toBeNull();
    expect(imageSize(png(10, 10), 'bmp')).toBeNull();
  });
});

describe('second review regressions', () => {
  const app1 = (orientation: number, le: boolean) => {
    const u16 = le ? le16 : be16;
    const u32 = (n: number) => (le ? [...be32(n)].reverse() : be32(n));
    const tiff = [...(le ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8), ...u16(1), ...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation), 0, 0, ...u32(0)];
    return bytes([0xff, 0xe1], be16(2 + 6 + tiff.length), 'Exif\0\0', tiff);
  };
  const oriented = (o: number, le = false) =>
    bytes([0xff, 0xd8], [...app1(o, le)], [0xff, 0xc0], be16(11), [8], be16(20), be16(40), [1, 1, 0x11, 0], [0xff, 0xd9]);
  it('swaps JPEG width and height for EXIF orientations 5 to 8', () => {
    expect(imageSize(oriented(6), 'jpg')).toEqual({ width: 20, height: 40 });
    expect(imageSize(oriented(8, true), 'jpg')).toEqual({ width: 20, height: 40 });
    expect(imageSize(oriented(1), 'jpg')).toEqual({ width: 40, height: 20 });
    expect(imageSize(oriented(3, true), 'jpg')).toEqual({ width: 40, height: 20 });
  });
  it('skips standalone JPEG markers before the frame header', () => {
    const buf = bytes([0xff, 0xd8, 0xff, 0xd0, 0xff, 0x01, 0xff, 0xc0, 0, 11, 8, 0, 10, 0, 20, 1, 1, 0x11, 0, 0xff, 0xd9]);
    expect(imageSize(buf, 'jpg')).toEqual({ width: 20, height: 10 });
  });
  it('ends a doctype after its internal subset, ignoring quoted text', () => {
    const spoof = `<!DOCTYPE x [<!ENTITY a "><svg width='1' height='1'>"><!ENTITY b "<script/>">]><svg width="500" height="400">&b;</svg>`;
    expect(imageSize(svg(spoof), 'svg')).toEqual({ width: 500, height: 400 });
    const illustrator = '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd" [ <!ENTITY ns_svg "http://www.w3.org/2000/svg"> ]><svg width="7" height="8"/>';
    expect(imageSize(svg(illustrator), 'svg')).toEqual({ width: 7, height: 8 });
    expect(sniff(svg('<!DOCTYPE x [ <!ENTITY a "]>"> <svg/>'))).toBeNull();
  });
  it('reads an SVG whose prolog runs past 4 KB', () => {
    expect(imageSize(svg(`<!--${'x'.repeat(5000)}--><svg width="10" height="10"/>`), 'svg')).toEqual({ width: 10, height: 10 });
  });
  it('reads SVG attributes by exact name, quote-aware', () => {
    expect(imageSize(svg(`<svg data-a=" width='5000'" width="10" height="10"/>`), 'svg')).toEqual({ width: 10, height: 10 });
    expect(imageSize(svg('<svg aria-label="a>b" width="10" height="10"/>'), 'svg')).toEqual({ width: 10, height: 10 });
  });
  it('refuses sizes above 2^31-1', () => {
    expect(imageSize(svg('<svg viewBox="0 0 1e308 1e308"/>'), 'svg')).toBeNull();
    expect(imageSize(png(0xffffffff, 1), 'png')).toBeNull();
  });
});
