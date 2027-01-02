// Pure helpers for the keyframe table (Direct Building B8.4), kept apart from KeyframeTable.tsx so tests can load them.
import {
  KEYFRAME_WHITELIST, PresetEditError, setKeyframeValue, type Keyframe, type KeyframeProp, type PresetDraft,
} from '@sage/app-core/preset-editor';
import { numOrText } from './editor-model.ts';

export type ColumnProp = Exclude<KeyframeProp, 'offset'>;
const COLUMN_PROPS = KEYFRAME_WHITELIST.filter((p): p is ColumnProp => p !== 'offset');

/** Example values shown as placeholders, so an empty cell says what it takes. */
export const PROP_HINTS: Record<ColumnProp, string> = {
  opacity: '0 to 1', translate: '20px 0', rotate: '45deg', scale: '1.2', filter: 'blur(4px)',
  clipPath: 'inset(0 50% 0 0)', draw: '0 to 1', type: '0 to 1',
};

/** The value a picked property starts with on the first keyframe: the property's resting state. */
export const NEW_VALUES: Record<ColumnProp, number | string> = {
  opacity: 1, translate: '0px 0px', rotate: '0deg', scale: 1, filter: 'none', clipPath: 'inset(0)', draw: 1, type: 1,
};

/** The union of every keyframe's properties, in whitelist order; offset has its own row. */
export const keyframeColumns = (kf: readonly Keyframe[]): ColumnProp[] => shownColumns(kf, []);

/** The shown columns: the union plus `kept` (picked columns), so blanking a column's last value to retype it keeps it. */
export const shownColumns = (kf: readonly Keyframe[], kept: readonly ColumnProp[]): ColumnProp[] =>
  COLUMN_PROPS.filter((p) => kept.includes(p) || kf.some((k) => k[p] !== undefined));

/** Adds `p` as a column by giving the first keyframe its resting value. */
export const addColumn = (d: PresetDraft, call: number, p: ColumnProp): PresetDraft =>
  setKeyframeValue(d, call, 0, p, NEW_VALUES[p]);

/** Removes column `p`: the property leaves every keyframe of the call. */
export const clearColumn = (d: PresetDraft, call: number, kf: readonly Keyframe[], p: ColumnProp): PresetDraft =>
  kf.reduce((acc, _, k) => setKeyframeValue(acc, call, k, p, undefined), d);

/** Commits offset text for keyframe `k`: blank clears it, anything unreadable or out of order is refused. */
export function commitOffset(d: PresetDraft, call: number, kf: readonly Keyframe[], k: number, text: string): PresetDraft {
  const value = offsetValue(text);
  checkOffset(kf, k, value);
  return setKeyframeValue(d, call, k, 'offset', value);
}

/** The whitelisted properties the picker can still add as columns. */
export const pickableProps = (columns: readonly ColumnProp[]): ColumnProp[] =>
  COLUMN_PROPS.filter((p) => !columns.includes(p));

/** A cell's text as a keyframe value: blank clears the property, numbers stay numbers, the rest is CSS text. */
export const cellValue = (text: string): number | string | undefined => (text.trim() === '' ? undefined : numOrText(text));

/** An offset cell's text as a value: blank clears the offset, anything else is read as a number (NaN is refused later). */
export const offsetValue = (text: string): number | undefined => (text.trim() === '' ? undefined : Number(text));

/** The offsets the player uses: missing first and last default to 0 and 1, the rest spread evenly between explicit ones. */
export function impliedOffsets(kf: readonly Keyframe[]): number[] {
  const last = kf.length - 1;
  const fixed = kf.map((k, i) => k.offset ?? (i === last ? 1 : i === 0 ? 0 : undefined));
  return fixed.map((o, i) => {
    if (o !== undefined) return o;
    const a = fixed.slice(0, i).findLastIndex((x) => x !== undefined);
    const b = i + fixed.slice(i).findIndex((x) => x !== undefined);
    const lo = fixed[a]!;
    return lo + ((fixed[b]! - lo) * (i - a)) / (b - a);
  });
}

/** Refuses an offset outside 0..1 or outside its explicit neighbours, so offsets stay sorted; undefined clears it. */
export function checkOffset(kf: readonly Keyframe[], k: number, value: number | undefined): void {
  if (value === undefined) return;
  const lo = kf.slice(0, k).findLast((x) => x.offset !== undefined)?.offset ?? 0;
  const hi = kf.slice(k + 1).find((x) => x.offset !== undefined)?.offset ?? 1;
  if (!(Number.isFinite(value) && value >= lo && value <= hi)) {
    throw new PresetEditError(`offset must be between ${lo} and ${hi}`);
  }
}
