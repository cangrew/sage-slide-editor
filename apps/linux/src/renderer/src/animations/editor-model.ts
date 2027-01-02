// Pure helpers for the preset editor sheet, kept apart from PresetEditor.tsx so tests can load them.

/** A time field holds seconds or an expression such as "dur". Text becomes a number only when it
 *  round-trips exactly, so a half-typed "1." or "1.50" keeps its dot and zeros while typing, and
 *  "Infinity" or "NaN" stay text that presets.expand reports as typed (JSON would send null). */
export const numOrText = (s: string): number | string => {
  const t = s.trim();
  const n = Number(t);
  return t !== '' && Number.isFinite(n) && String(n) === t ? n : s;
};
