// The CSS colors a theme uses, as RGBA in 0...1 (sRGB), for color wells (port of CSSColor.swift).
// Parses `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()`/`rgba()` (commas or spaces, `/ alpha`,
// percentages) and a few names; formats back as `#rrggbb`, or `rgba(r, g, b, a)` when not opaque.

const NAMES: Readonly<Record<string, string>> = {
  black: '#000000', white: '#ffffff', transparent: '#00000000', red: '#ff0000', green: '#008000',
  blue: '#0000ff', gray: '#808080', grey: '#808080', tomato: '#ff6347', gold: '#ffd700', orange: '#ffa500',
};

const OPAQUE_FROM = 0.9995;
const HEX_DIGITS = /^[0-9a-f]+$/;
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/;

const clamp = (v: number): number => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

/** A plain number, or undefined (a percentage is `p%` with the number before it). */
function numberOf(p: string): number | undefined {
  return NUMBER.test(p) ? Number(p) : undefined;
}

function fraction(p: string, unit: number): number | undefined {
  const isPercent = p.endsWith('%');
  const n = numberOf(isPercent ? p.slice(0, -1) : p);
  if (n === undefined) return undefined;
  return isPercent ? n / 100 : n / unit;
}

export class CSSColor {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
  readonly alpha: number;

  constructor(red: number, green: number, blue: number, alpha = 1) {
    this.red = clamp(red);
    this.green = clamp(green);
    this.blue = clamp(blue);
    this.alpha = clamp(alpha);
  }

  /** The color a CSS string names, or undefined when it is not one of the supported forms. */
  static parse(css: string): CSSColor | undefined {
    const s = css.replace(/^[ \t]+|[ \t]+$/g, '').toLowerCase();
    const named = NAMES[s];
    if (named !== undefined) return CSSColor.parse(named);
    if (s.startsWith('#')) return CSSColor.parseHex(s.slice(1));
    return CSSColor.parseRGB(s);
  }

  private static parseHex(digits: string): CSSColor | undefined {
    if (![3, 4, 6, 8].includes(digits.length) || !HEX_DIGITS.test(digits)) return undefined;
    let h = digits.length <= 4 ? [...digits].map((c) => c + c).join('') : digits;
    if (h.length === 6) h += 'ff';
    const byte = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
    return new CSSColor(byte(0), byte(2), byte(4), byte(6));
  }

  private static parseRGB(s: string): CSSColor | undefined {
    const open = s.indexOf('(');
    if (!s.startsWith('rgb') || open === -1 || !s.endsWith(')')) return undefined;
    const parts = s.slice(open + 1, -1).replaceAll('/', ' ').replaceAll(',', ' ').split(' ').filter((p) => p !== '');
    if (parts.length !== 3 && parts.length !== 4) return undefined;
    const r = fraction(parts[0]!, 255);
    const g = fraction(parts[1]!, 255);
    const b = fraction(parts[2]!, 255);
    if (r === undefined || g === undefined || b === undefined) return undefined;
    const a = parts.length === 4 ? fraction(parts[3]!, 1) : 1;
    return a === undefined ? undefined : new CSSColor(r, g, b, a);
  }

  /** `#rrggbb` when opaque, else `rgba(r, g, b, a)` (alpha to 3 places). */
  get css(): string {
    const [r, g, b] = [this.red, this.green, this.blue].map((c) => Math.round(c * 255)) as [number, number, number];
    if (this.alpha >= OPAQUE_FROM) {
      return '#' + [r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('');
    }
    const a = Math.round(this.alpha * 1000) / 1000;
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }

  /** Relative luminance (WCAG), for contrast checks. */
  get luminance(): number {
    const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * lin(this.red) + 0.7152 * lin(this.green) + 0.0722 * lin(this.blue);
  }

  /** WCAG contrast ratio of two opaque colors (1...21). */
  static contrast(a: CSSColor, b: CSSColor): number {
    const [x, y] = [a.luminance, b.luminance];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }
}
