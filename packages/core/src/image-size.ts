// Natural size and type sniffing for the image formats assets.add accepts. Pure byte reads,
// no decoding: PNG IHDR, JPEG SOF0-2, GIF screen size, WebP VP8/VP8L/VP8X and SVG attributes.

export type ImageKind = 'png' | 'jpeg' | 'gif' | 'webp' | 'svg';
export interface ImageSize { width: number; height: number }

const EXT_KIND: Readonly<Record<string, ImageKind>> = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif', webp: 'webp', svg: 'svg' };
/** The PNG spec maximum; larger sizes are refused rather than written into element geometry. */
const MAX_IMAGE_DIM = 2 ** 31 - 1;
/** Prolog items that may precede the root element, each with the text that closes it. The doctype is scanned on its own. */
const SVG_PROLOG: readonly (readonly [string, string])[] = [['<?xml', '?>'], ['<!--', '-->']];
/** The root start tag, attribute by quoted attribute, so a '>' inside a value does not end it. */
const SVG_START = /^<svg((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/;
const SVG_ATTR = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
/** EXIF orientations 5 to 8 turn the image a quarter, so the browser swaps the frame's sides. */
const EXIF_ORIENTATION = 0x0112;

const ascii = (buf: Uint8Array, at: number, len: number) => String.fromCharCode(...buf.subarray(at, at + len));
const be16 = (buf: Uint8Array, at: number) => (buf[at]! << 8) | buf[at + 1]!;
const be32 = (buf: Uint8Array, at: number) => ((buf[at]! << 24) | (buf[at + 1]! << 16) | (buf[at + 2]! << 8) | buf[at + 3]!) >>> 0;
const le16 = (buf: Uint8Array, at: number) => buf[at]! | (buf[at + 1]! << 8);
const le24 = (buf: Uint8Array, at: number) => buf[at]! | (buf[at + 1]! << 8) | (buf[at + 2]! << 16);
const inRange = (n: number) => Number.isFinite(n) && n > 0 && n <= MAX_IMAGE_DIM;
const sized = (width: number, height: number): ImageSize | null => (inRange(width) && inRange(height) ? { width, height } : null);

/** The image type the magic bytes say, or null for anything unsupported. */
export function sniff(buf: Uint8Array): ImageKind | null {
  if (buf.length >= 8 && buf[0] === 0x89 && ascii(buf, 1, 7) === 'PNG\r\n\x1a\n') return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 6 && /^GIF8[79]a$/.test(ascii(buf, 0, 6))) return 'gif';
  if (buf.length >= 12 && ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 4) === 'WEBP') return 'webp';
  // The whole text, as svgSize reads it: svgRoot is linear and stops at the first non-prolog item.
  return svgRoot(new TextDecoder('utf-8', { fatal: false }).decode(buf)) >= 0 ? 'svg' : null;
}

/** Skips the BOM, whitespace, XML declaration, comments and doctype in one linear pass;
 *  returns the offset of the root `<svg`, or -1 when the first element is anything else. */
function svgRoot(text: string): number {
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (;;) {
    while (at < text.length && /\s/.test(text[at]!)) at += 1;
    const end = prologEnd(text, at);
    if (end === undefined) return /^<svg[\s>/]/i.test(text.slice(at, at + 5)) ? at : -1;
    if (end < 0) return -1;
    at = end;
  }
}

/** The offset just past the prolog item at `at`, -1 when it never closes, undefined when there is none. */
function prologEnd(text: string, at: number): number | undefined {
  const head = text.slice(at, at + 9).toLowerCase();
  if (head === '<!doctype') return doctypeEnd(text, at + 9);
  const item = SVG_PROLOG.find(([open]) => head.startsWith(open));
  if (!item) return undefined;
  const end = text.indexOf(item[1], at + item[0].length);
  return end < 0 ? -1 : end + item[1].length;
}

/** The '>' closing a doctype, skipping quoted strings and the [...] internal subset. */
function doctypeEnd(text: string, at: number): number {
  let quote = '';
  let depth = 0;
  for (let i = at; i < text.length; i += 1) {
    const c = text[i]!;
    if (quote) { if (c === quote) quote = ''; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === '[') depth += 1;
    else if (c === ']') depth -= 1;
    else if (c === '>' && depth <= 0) return i + 1;
  }
  return -1;
}

function pngSize(buf: Uint8Array): ImageSize | null {
  if (buf.length < 24 || ascii(buf, 12, 4) !== 'IHDR') return null;
  return sized(be32(buf, 16), be32(buf, 20));
}

/** Walks the marker segments to the first baseline, extended or progressive frame header. */
function jpegSize(buf: Uint8Array): ImageSize | null {
  let at = 2;
  let orientation = 1;
  while (at + 4 <= buf.length) {
    if (buf[at] !== 0xff) return null;
    const marker = buf[at + 1]!;
    if (marker === 0xff) { at += 1; continue; }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { at += 2; continue; }
    if (marker === 0xd9 || marker === 0xda) return null;
    const len = be16(buf, at + 2);
    if (marker === 0xe1 && ascii(buf, at + 4, 6) === 'Exif\0\0') orientation = exifOrientation(buf, at + 10, Math.min(at + 2 + len, buf.length));
    if (marker >= 0xc0 && marker <= 0xc2) {
      if (at + 9 > buf.length) return null;
      const [w, h] = [be16(buf, at + 7), be16(buf, at + 5)];
      return orientation >= 5 && orientation <= 8 ? sized(h, w) : sized(w, h);
    }
    at += 2 + len;
  }
  return null;
}

/** The IFD0 Orientation tag of the TIFF block in [tiff, end), or 1 when it is missing or unreadable. */
function exifOrientation(buf: Uint8Array, tiff: number, end: number): number {
  const order = ascii(buf, tiff, 2);
  if (tiff + 8 > end || (order !== 'II' && order !== 'MM')) return 1;
  const u16 = (at: number) => (order === 'II' ? le16(buf, at) : be16(buf, at));
  const u32 = (at: number) => (order === 'II' ? u16(at) + u16(at + 2) * 0x10000 : be32(buf, at));
  const ifd = tiff + u32(tiff + 4);
  if (ifd + 2 > end) return 1;
  for (let i = 0, entry = ifd + 2; i < u16(ifd) && entry + 12 <= end; i += 1, entry += 12) {
    if (u16(entry) === EXIF_ORIENTATION) return u16(entry + 8);
  }
  return 1;
}

function gifSize(buf: Uint8Array): ImageSize | null {
  return buf.length < 10 ? null : sized(le16(buf, 6), le16(buf, 8));
}

function webpSize(buf: Uint8Array): ImageSize | null {
  const chunk = ascii(buf, 12, 4);
  if (buf.length < (chunk === 'VP8L' ? 25 : 30)) return null;
  if (chunk === 'VP8X') return sized(le24(buf, 24) + 1, le24(buf, 27) + 1);
  if (chunk === 'VP8L') {
    if (buf[20] !== 0x2f) return null;
    const bits = (buf[21]! | (buf[22]! << 8) | (buf[23]! << 16) | (buf[24]! << 24)) >>> 0;
    return sized((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  if (chunk === 'VP8 ') {
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null;
    return sized(le16(buf, 26) & 0x3fff, le16(buf, 28) & 0x3fff);
  }
  return null;
}

/** A plain number or px length; percentages and other units give NaN. */
const svgLength = (v: string | undefined) => (v && /^\s*[\d.]+\s*(px)?\s*$/.test(v) ? Number.parseFloat(v) : Number.NaN);

function svgSize(buf: Uint8Array): ImageSize | null {
  const text = new TextDecoder().decode(buf);
  const root = svgRoot(text);
  const tag = root < 0 ? undefined : SVG_START.exec(text.slice(root))?.[1];
  if (tag === undefined) return null;
  const attrs = new Map([...tag.matchAll(SVG_ATTR)].map((m) => [m[1]!, m[2] ?? m[3] ?? ''] as const));
  const direct = sized(svgLength(attrs.get('width')), svgLength(attrs.get('height')));
  if (direct) return direct;
  const box = (attrs.get('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  return box.length === 4 ? sized(box[2]!, box[3]!) : null;
}

const READERS: Readonly<Record<ImageKind, (buf: Uint8Array) => ImageSize | null>> = {
  png: pngSize, jpeg: jpegSize, gif: gifSize, webp: webpSize, svg: svgSize,
};

/** The natural size of an image, or null when the bytes are not the type `ext` names or cannot be read. */
export function imageSize(buf: Uint8Array, ext: string): ImageSize | null {
  const kind = EXT_KIND[ext.toLowerCase().replace(/^\./, '')];
  if (!kind || sniff(buf) !== kind) return null;
  return READERS[kind](buf);
}
