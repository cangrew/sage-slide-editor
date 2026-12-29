// Where the format bar goes, and the font size stepper's rule (pure, unit-tested).
import type { CanvasRect } from '@sage/app-core/inspector-canvas';

const MARGIN = 10;

export function placeBar(rect: CanvasRect, bar: { w: number; h: number }, area: { w: number; h: number }): { x: number; y: number } {
  const x = Math.min(Math.max(MARGIN, rect.x + rect.w / 2 - bar.w / 2), Math.max(MARGIN, area.w - bar.w - MARGIN));
  const above = rect.y - bar.h - MARGIN;
  if (above >= MARGIN) return { x, y: above };
  const below = rect.y + rect.h + MARGIN;
  if (below + bar.h <= area.h - MARGIN) return { x, y: below };
  return { x, y: Math.max(MARGIN, rect.y + MARGIN) };
}

/** Font size steps: 2 px below 40 px, 4 px from 40 up, snapping to the step. */
export function stepFontSize(size: number, up: boolean): number {
  const step = (up ? size : size - 1) >= 40 ? 4 : 2;
  const snapped = up ? Math.floor(size / step) * step + step : Math.ceil(size / step) * step - step;
  return Math.max(1, snapped);
}
