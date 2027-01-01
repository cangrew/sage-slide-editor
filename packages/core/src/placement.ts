// placement.ts: where new elements go and what they are called. Pure, so the GUI (through talk.compose)
// and Claude's tools (in process) compute the same boxes and ids.

import { sceneElements } from './html.ts';
import { PRIMITIVE_KINDS, type ArrowPoint, type PrimitiveBox, type PrimitiveKind } from './primitives.ts';

/** The stage in CSS px. */
export const STAGE = { w: 1920, h: 1080 } as const;
/** The box an image is scaled down to fit in, by default. */
export const IMAGE_FIT = { w: 960, h: 540 } as const;
/** A paste lands this many px right of and below the original. */
export const PASTE_OFFSET = 24;

const DEFAULT_SIZES: Record<PrimitiveKind, { w: number; h: number }> = {
  text: { w: 480, h: 120 },
  box: { w: 320, h: 200 },
  ellipse: { w: 240, h: 240 },
  image: { w: 480, h: 270 },
};
const DEFAULT_ARROW_LENGTH = 320;
const HEX_IDS = 0x10000;
const ELEMENT_KINDS: readonly string[] = [...PRIMITIVE_KINDS, 'arrow'];
const ROOT_ID = /^[A-Za-z_][\w-]*$/;

/** Rounds to hundredths, as primitives.ts does, so boxes stay short in the source. */
const round = (v: number): number => Math.round(v * 100) / 100 || 0;

/** A w by h box centred in the stage. */
function centred(w: number, h: number): PrimitiveBox {
  return { x: round((STAGE.w - w) / 2), y: round((STAGE.h - h) / 2), w, h };
}

/** The box a new element of `kind` gets when none is given: a fixed size, centred in the stage. */
export function defaultBox(kind: PrimitiveKind): PrimitiveBox {
  const size = Object.hasOwn(DEFAULT_SIZES, kind) ? DEFAULT_SIZES[kind] : undefined;
  if (!size) throw new Error(`unknown primitive kind ${JSON.stringify(kind)}: expected ${PRIMITIVE_KINDS.join(', ')}`);
  return centred(size.w, size.h);
}

/** A 320 px horizontal arrow, left to right, centred in the stage. */
export function defaultArrow(): { from: ArrowPoint; to: ArrowPoint } {
  const y = STAGE.h / 2;
  return { from: { x: (STAGE.w - DEFAULT_ARROW_LENGTH) / 2, y }, to: { x: (STAGE.w + DEFAULT_ARROW_LENGTH) / 2, y } };
}

/** An image of natural size w by h, scaled down (never up) to fit 960x540, centred in the stage. */
export function fitImage(w: number, h: number): PrimitiveBox {
  if (![w, h].every((v) => Number.isFinite(v) && v > 0)) throw new Error(`image size must be positive finite numbers: ${JSON.stringify({ w, h })}`);
  const s = Math.min(1, IMAGE_FIT.w / w, IMAGE_FIT.h / h);
  return centred(round(w * s), round(h * s));
}

/**
 * The ids pasteElement(…, {id, html}) writes, as [old id, new id] in document order: the root's id
 * (null when it had none) becomes `id`, and each descendant id d becomes `${id}-${d}`.
 */
export function pasteIdMap(id: string, html: string): [string | null, string][] {
  const els = sceneElements(html.trim());
  const tops = els.filter((e) => e.parent === -1);
  if (tops.length !== 1) throw new Error(`a paste needs exactly one top-level element, not ${tops.length}`);
  const rest = els.slice(1).flatMap((e): [string, string][] => (e.id ? [[e.id, `${id}-${e.id}`]] : []));
  return [[els[0]!.id || null, id], ...rest];
}

/**
 * A fresh id `${root}-x-${kind}-<4hex>` that is not in `taken`. rand (in [0, 1)) picks the start;
 * taken candidates step to the next hex value, so the result is deterministic for a given rand.
 */
export function newElementId(root: string, kind: PrimitiveKind | 'arrow', taken: ReadonlySet<string>, rand: () => number = Math.random): string {
  if (!ROOT_ID.test(root)) throw new Error(`bad root id ${JSON.stringify(root)}`);
  if (!ELEMENT_KINDS.includes(kind)) throw new Error(`unknown kind ${JSON.stringify(kind)}: expected ${ELEMENT_KINDS.join(', ')}`);
  const r = rand();
  if (!(r >= 0 && r < 1)) throw new Error(`rand must return a number in [0, 1): ${r}`);
  const start = Math.floor(r * HEX_IDS);
  for (let i = 0; i < HEX_IDS; i++) {
    const id = `${root}-x-${kind}-${((start + i) % HEX_IDS).toString(16).padStart(4, '0')}`;
    if (!taken.has(id)) return id;
  }
  throw new Error(`no free id left for ${root}-x-${kind}`);
}
