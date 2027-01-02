// The editing overlay script (packages/engine/src/canvas.js), injected only into the canvas
// film of an editable talk. In development it is read fresh from the repository the sidecar
// runs from (a change to canvas.js needs no app rebuild); a packaged app uses its own copy.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SidecarLocator, type LocatorInput } from '@sage/app-core/sidecar-locator';

export const CANVAS_RELATIVE_PATH = 'packages/engine/src/canvas.js';
export const CANVAS_RESOURCE = 'canvas.js';

export function canvasScriptPath(locator: LocatorInput): string | undefined {
  if (locator.resources !== undefined && SidecarLocator.usesBundle(locator)) return join(locator.resources, CANVAS_RESOURCE);
  const repo = SidecarLocator.repoRoot(locator);
  return repo === undefined ? undefined : join(repo, CANVAS_RELATIVE_PATH);
}

export function canvasScript(locator: LocatorInput): string | undefined {
  const p = canvasScriptPath(locator);
  if (!p) return undefined;
  try { return readFileSync(p, 'utf8'); } catch { return undefined; }
}

/**
 * What canvas.js's enable() gets on Linux: Ctrl (not Super) turns snapping off while dragging,
 * build turns on the direct building gestures, diagram lets drawings be entered and their parts
 * selected, reportNodes posts node mode's state for Edit Points, drop posts dropped images (main
 * checks each one again), and menu the element context menu (build/context-menu.ts).
 */
export const CANVAS_OPTIONS = { noSnapKey: 'ctrlKey', build: true, diagram: true, reportNodes: true, drop: true, menu: true } as const;
