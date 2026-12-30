// rebase.ts: carry patches (an undo's inverse) across later edits that touched other bytes.
// Each step is a set of disjoint patches against the text the previous step produced, the
// same shape as Edit.patches. A patch is shifted by every step patch wholly before it; one
// that overlaps a step patch, or inserts at the same point as a step insert, is refused.
import type { Patch } from './patch.ts';

const isInsert = (p: Patch): boolean => p.range[0] === p.range[1];

/** True when the two same-file patches cannot be reordered without changing the result. */
function conflicts(p: Patch, s: Patch): boolean {
  const [ps, pe] = p.range, [ss, se] = s.range;
  if (isInsert(p) && isInsert(s)) return ps === ss;
  return ps < se && ss < pe;
}

/** True when the step patch `s` lies wholly before `p`, so `p` shifts by its delta. */
function before(s: Patch, p: Patch): boolean {
  return s.range[1] <= p.range[0] && !(isInsert(s) && isInsert(p) && s.range[0] === p.range[0]);
}

const delta = (s: Patch): number => s.newText.length - (s.range[1] - s.range[0]);

/** Rebase one patch over one step; null on a conflict. */
function rebaseOne(p: Patch, step: readonly Patch[]): Patch | null {
  let shift = 0;
  for (const s of step) {
    if (s.file !== p.file) continue;
    if (conflicts(p, s)) return null;
    if (before(s, p)) shift += delta(s);
  }
  return shift === 0 ? p : { ...p, range: [p.range[0] + shift, p.range[1] + shift] };
}

/**
 * Rebase `inverse` (patches against some text) across `steps` applied to that text in order.
 * Returns the patches against the final text, or null when any step overlaps a patch.
 */
export function rebasePatches(inverse: readonly Patch[], steps: readonly (readonly Patch[])[]): Patch[] | null {
  let out: Patch[] = [...inverse];
  for (const step of steps) {
    const next: Patch[] = [];
    for (const p of out) {
      const r = rebaseOne(p, step);
      if (!r) return null;
      next.push(r);
    }
    out = next;
  }
  return out;
}
