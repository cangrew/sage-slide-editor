// stretch.ts: stretchBeat scales a beat's relative times by a factor, in its motion source.
//
// Rewritten: numeric-literal time arguments of direct `B.<method>(...)` calls (start times,
// durations) and literal `dur` / `stagger` in their options object, plus the beat's explicit
// `hold` in talk.json. A call is rewritten all-or-nothing; these forms are reported in
// `skipped` and left untouched:
//   - non-literal time arguments (`0.4 + i * 0.1`, variables, template-computed values)
//   - an options argument that is not an object literal, or non-literal dur/stagger in it
//   - helper calls that receive B (`B.lib.x(B, …)`, `W.px(B, …)`): argument meaning unknown
//   - `B.T.*` calls (absolute times)
// Default durations (e.g. `B.in`'s 1 s) are not materialized, so they do not stretch.
import { lineCol } from './diagnostics.ts';
import { setMemberPatch } from './jsonedit.ts';
import { registrations } from './motionsrc.ts';
import { EditError, makeEdit, type Edit, type Patch } from './patch.ts';
import { locate, type SpineSources } from './edit-spine.ts';
import { member } from './jsonast.ts';
import { beatParam, callSites, fmtNum, numLit, TIME_ARGS, type N } from './motionast.ts';

export { TIME_ARGS };
const OPT_KEYS = new Set(['dur', 'stagger']);

export interface StretchSkip { file: string; line: number; col: number; call: string; reason: string }
export interface StretchResult extends Edit { stretched: number; skipped: StretchSkip[] }

export function stretchBeat(src: SpineSources, ref: string, factor: number): StretchResult {
  if (!(factor > 0) || !Number.isFinite(factor)) throw new EditError('bad-factor', 'factor must be a positive number');
  const chId = ref.slice(0, ref.indexOf('.'));
  const patches: Patch[] = [], skipped: StretchSkip[] = [];
  const texts: Record<string, string> = { [src.spine.path]: src.spine.text };
  let stretched = 0;

  // hold in talk.json
  const beat = locate(src, ref).node;
  const hold = member(beat, 'hold')?.value;
  if (hold?.kind === 'literal' && typeof hold.value === 'number') patches.push(setMemberPatch(src.spine.path, src.spine.text, beat, 'hold', +(hold.value * factor).toFixed(6)));

  const mf = src.motion?.(chId);
  const reg = mf ? registrations(mf.text).find((r) => r.id === ref) : undefined;
  if (mf && reg?.fn) {
    texts[mf.path] = mf.text;
    const fn = reg.fn as N;
    const bName = beatParam(fn);
    const skip = (n: N, reason: string) => {
      const { line, col } = lineCol(mf.text, n.start);
      skipped.push({ file: mf.path, line, col, call: mf.text.slice(n.start, Math.min(n.end, n.start + 80)), reason });
    };
    if (!bName) skip(fn, 'beat function has no simple B parameter');
    else for (const site of callSites(fn, bName)) {
      const n = site.call;
      if (site.kind === 'absolute') { skip(n, 'B.T call uses absolute times'); continue; }
      if (site.kind === 'helper') { skip(n, 'helper call receives B; its time arguments are unknown'); continue; }
      const r = callLiterals(n, TIME_ARGS[site.method!]!);
      if (typeof r === 'string') { skip(n, r); continue; }
      for (const l of r) patches.push({ file: mf.path, range: [l.start, l.end], newText: fmtNum(l.value * factor) });
      stretched++;
    }
  }
  return { ...makeEdit(texts, patches), stretched, skipped };
}

type Lit = NonNullable<ReturnType<typeof numLit>>;
/** A call's stretchable literals, or the reason it cannot be stretched. */
function callLiterals(n: N, spec: { times: number[]; opts?: number }): Lit[] | string {
  const args = n.arguments as N[];
  const lits: Lit[] = [];
  for (const i of spec.times) {
    if (!args[i]) continue;
    const l = numLit(args[i]);
    if (!l) return `argument ${i + 1} is not a numeric literal`;
    lits.push(l);
  }
  const o = spec.opts !== undefined ? args[spec.opts] : undefined;
  if (!o) return lits;
  if (o.type !== 'ObjectExpression') return 'options argument is not an object literal';
  for (const p of o.properties as N[]) {
    const key = p.type === 'Property' && !p.computed ? (p.key.name ?? p.key.value) : null;
    if (key === null && p.type !== 'Property') return 'options object uses spread';
    if (!OPT_KEYS.has(key)) continue;
    const l = numLit(p.value);
    if (!l) return `option ${key} is not a numeric literal`;
    lits.push(l);
  }
  return lits;
}
