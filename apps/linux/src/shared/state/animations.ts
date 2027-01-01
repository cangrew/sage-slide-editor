// The Animation pane and the preset catalog the Timing picker reads (Direct Building B6).
// This feature's slice of AppState (AppState['animations']): plain data, plus the pure catalog
// lookups both processes read. The main process fills the catalog from presets.list (animations/install.ts).
import type { KnownPresets, PresetCategory } from '@sage/app-core/animation-model';

/** Where a preset comes from; a talk preset shadows a library or built-in one with its id. */
export type PresetScope = 'builtin' | 'library' | 'talk';

/** One preset card in the gallery and the Timing picker. */
export interface PresetCardView {
  id: string;
  name: string;
  /** entrance, emphasis, exit or path, as the preset document declares it. */
  category: string;
  scope: PresetScope;
  description: string | null;
}

/** The step the canvas is previewing now. */
export interface AnimationPreviewView {
  /** The element the preview plays on. */
  target: string;
  presetId: string;
}

export interface AnimationsState {
  catalog: readonly PresetCardView[];
  selectedId: string | null;
  /** presets.list is in flight. */
  loading: boolean;
  /** Why the last load or action failed, or what it did. */
  status: string | null;
  previewing: AnimationPreviewView | null;
  /** Bumped by animations.show; the talk window switches to the Animation tab when it changes. */
  shown: number;
}

export const initialAnimations: AnimationsState = {
  catalog: [], selectedId: null, loading: false, status: null, previewing: null, shown: 0,
};

/**
 * One card per id as core plays it: a talk preset over a built-in one, in the order ids first appear.
 * Core's catalog holds only those two scopes (presetCatalog in core/src/presets/catalog.ts), so a
 * library preset is left out until it is copied into the talk, and it never shadows a built-in.
 */
function resolvedCatalog(catalog: readonly PresetCardView[]): PresetCardView[] {
  const byId = new Map<string, PresetCardView>();
  for (const p of catalog) {
    if (p.scope === 'library') continue;
    const had = byId.get(p.id);
    if (!had || (p.scope === 'talk' && had.scope !== 'talk')) byId.set(p.id, p);
  }
  return [...byId.values()];
}

/** The resolved catalog by id, as the step model and build.timing read it. */
export function knownPresets(catalog: readonly PresetCardView[]): KnownPresets {
  return new Map(resolvedCatalog(catalog).map((p) => [p.id, p.category as PresetCategory]));
}

/** The presets the Appears or Leaves picker offers. */
export function presetChoices(catalog: readonly PresetCardView[], category: 'entrance' | 'exit'): PresetCardView[] {
  return resolvedCatalog(catalog).filter((p) => p.category === category);
}
