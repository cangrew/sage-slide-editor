// The theme editor's and detail panel's small text and colour rules (pure, unit-tested).
import { CSSColor } from '@sage/app-core/css-color';
import type { FontRole } from '../../../shared/state/themes.ts';

const GREY = new CSSColor(0.5, 0.5, 0.5);

/** The editor's note beside a font: "Google · 400, 700", "built in" or "system". */
export function fontSourceLine(f: FontRole): string {
  if (f.source === 'google') return `Google · ${(f.weights ?? []).join(', ')}`;
  return f.source === 'engine' ? 'built in' : 'system';
}

/** The detail panel's line for a role: "Fraunces  (Google, embedded)". */
export function fontDetailLine(f: FontRole): string {
  const note = f.source === 'google' ? '(Google, embedded)' : f.source === 'engine' ? '(built in)' : '(system)';
  return `${f.family}  ${note}`;
}

export function opacityOf(css: string): number {
  return CSSColor.parse(css)?.alpha ?? 1;
}

/** A colour input's `#rrggbb` with the old colour's opacity kept. */
export function withHex(css: string, hex: string): string {
  const picked = CSSColor.parse(hex) ?? GREY;
  return new CSSColor(picked.red, picked.green, picked.blue, opacityOf(css)).css;
}

/** The colour with a new opacity (0...1). */
export function withAlpha(css: string, alpha: number): string {
  const c = CSSColor.parse(css) ?? GREY;
  return new CSSColor(c.red, c.green, c.blue, alpha).css;
}
