// Displays for presenting (the display half of Presentation.swift): Electron's screens as
// app-core Displays, the picker entries of the Audience Display and Presenter Display menus, and
// the window frames for a placement. Pure (plain data in, plain data out) so it is unit-tested.
import { findDisplay, placementShared, placeWindows, type Display, type DisplayChoice, type Placement } from '@sage/app-core/display-assignment';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The parts of Electron's Display this feature reads. */
export interface ScreenInfo {
  id: number;
  label: string;
  bounds: Rect;
  workArea: Rect;
}

/** Electron's displays, the primary one marked main. A display without a label is "Display n". */
export function toDisplays(screens: readonly ScreenInfo[], primaryId: number): Display[] {
  return screens.map((s, i) => ({ id: s.id, name: s.label.trim() || `Display ${i + 1}`, isMain: s.id === primaryId }));
}

export interface PickerEntry {
  label: string;
  /** null: Automatic. */
  choice: DisplayChoice | null;
  checked: boolean;
}

export type DisplayRole = 'audience' | 'presenter';

/**
 * One picker: Automatic (naming where it lands now), every connected display ("(main)" on the
 * primary one), and a remembered display that is not connected, so the choice stays visible.
 */
export function pickerEntries(displays: readonly Display[], choice: DisplayChoice | undefined, role: DisplayRole): PickerEntry[] {
  const auto = placeWindows(displays, undefined, undefined);
  const autoName = auto ? displays[auto[role]]?.name : undefined;
  const found = findDisplay(choice, displays);
  const entries: PickerEntry[] = [
    { label: autoName ? `Automatic (${autoName})` : 'Automatic', choice: null, checked: !choice },
    ...displays.map((d, i): PickerEntry => ({
      label: d.isMain ? `${d.name} (main)` : d.name,
      choice: { id: d.id, name: d.name },
      checked: !!choice && found === i,
    })),
  ];
  if (choice && found === undefined) entries.push({ label: `${choice.name} (not connected)`, choice, checked: true });
  return entries;
}

export interface Frames {
  audience: Rect;
  presenter: Rect;
  /** Both windows on one display (or no display information). */
  shared: boolean;
}

/** Without a placement (no displays reported): a default size near the origin. */
export const FALLBACK_FRAMES: Frames = {
  audience: { x: 0, y: 0, width: 1280, height: 720 },
  presenter: { x: 60, y: 60, width: 1280, height: 800 },
  shared: true,
};

/** When both share a display the presenter window is inset, so the film behind it shows. */
export const SHARED_INSET = { x: 60, y: 40 };

/** The audience covers its display; the presenter fills its display's work area. */
export function presentFrames(screens: readonly ScreenInfo[], placement: Placement | undefined): Frames {
  const a = placement ? screens[placement.audience] : undefined;
  const p = placement ? screens[placement.presenter] : undefined;
  if (!placement || !a || !p) return FALLBACK_FRAMES;
  const shared = placementShared(placement);
  const dx = shared ? SHARED_INSET.x : 0, dy = shared ? SHARED_INSET.y : 0;
  const w = p.workArea;
  return {
    audience: { ...a.bounds },
    presenter: { x: w.x + dx, y: w.y + dy, width: Math.max(1, w.width - 2 * dx), height: Math.max(1, w.height - 2 * dy) },
    shared,
  };
}
