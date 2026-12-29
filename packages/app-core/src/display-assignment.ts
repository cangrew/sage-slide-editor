// Which screen the audience film and the presenter window go on (port of DisplayAssignment.swift).
// Pure logic over a list of displays, so it is testable without hardware; the app feeds it
// the displays Electron reports (as plain data) and applies the result.

/** A connected display. `id` is stable while connected (and usually across reconnects); `name` is used when the id changed. */
export interface Display {
  readonly id: number;
  readonly name: string;
  /** The primary display (the one with the panel or menu bar). */
  readonly isMain: boolean;
}

/** A remembered choice; undefined means Automatic. */
export interface DisplayChoice {
  readonly id: number;
  readonly name: string;
}

/** Where each window goes, as indices into the displays. */
export interface Placement {
  readonly audience: number;
  readonly presenter: number;
}

export const choiceOf = (d: Display): DisplayChoice => ({ id: d.id, name: d.name });

/** Both windows on one display: the presenter waits behind the film (the swap shortcut brings it up). */
export const placementShared = (p: Placement): boolean => p.audience === p.presenter;

/**
 * The display a choice names: the same id, else (reconnected under a new id) the only one with
 * that name. Undefined when it is not connected.
 */
export function findDisplay(choice: DisplayChoice | undefined, displays: readonly Display[]): number | undefined {
  if (!choice) return undefined;
  const byId = displays.findIndex((d) => d.id === choice.id);
  if (byId !== -1) return byId;
  const named = displays.flatMap((d, i) => (d.name === choice.name ? [i] : []));
  return named.length === 1 ? named[0] : undefined;
}

/**
 * Automatic: the film on the first display without the main flag (a projector), the presenter
 * on the main one; with one display both share it. A chosen display that is not connected
 * counts as Automatic. Choosing only one side puts the other on a different display when
 * there is one.
 */
export function placeWindows(displays: readonly Display[], audience: DisplayChoice | undefined, presenter: DisplayChoice | undefined): Placement | undefined {
  if (displays.length === 0) return undefined;
  const main = Math.max(0, displays.findIndex((d) => d.isMain));
  const indices = displays.map((_, i) => i);
  const other = (i: number): number | undefined => indices.find((j) => j !== i && j !== main) ?? indices.find((j) => j !== i);
  const a = findDisplay(audience, displays);
  const p = findDisplay(presenter, displays);
  if (a !== undefined && p !== undefined) return { audience: a, presenter: p };
  if (a !== undefined) return { audience: a, presenter: a === main ? (other(a) ?? a) : main };
  if (p !== undefined) return { audience: other(p) ?? p, presenter: p };
  return { audience: indices.find((j) => j !== main) ?? main, presenter: main };
}

/** The choices that swap the current placement (both made explicit). */
export function swapped(displays: readonly Display[], placement: Placement): { audience: DisplayChoice; presenter: DisplayChoice } {
  return { audience: choiceOf(displays[placement.presenter]!), presenter: choiceOf(displays[placement.audience]!) };
}
