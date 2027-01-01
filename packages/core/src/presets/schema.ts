// presets/schema.ts: the sage-preset/1 format as a zod schema. A preset is declarative data
// (params plus keyframed calls); it never carries code, and every string that reaches CSS
// passes cssProblem. Unknown properties are errors, unlike the permissive talk spine.
import { z } from 'zod';

export const PRESET_FORMAT = 'sage-preset/1' as const;
export const MAX_CALLS = 8;
export const MAX_KEYFRAMES = 32;
export const MAX_SECONDS = 60;
export const MAX_PARAMS = 16;
export const MAX_ENUM_VALUES = 16;
export const MAX_ENUM_FIELDS = 16;
export const MAX_EXPR = 256;
const MAX_LABEL = 80;
/** Keys that name prototype machinery; never valid as a param, value or field name. */
const RESERVED_KEYS = ['__proto__', 'constructor', 'prototype'] as const;

/** Animatable keyframe properties. Individual translate, rotate and scale; never transform. */
export const KEYFRAME_PROPS = [
  'offset', 'opacity', 'translate', 'rotate', 'scale', 'filter', 'clipPath', 'draw', 'type',
] as const;
export const CALL_FNS = ['anim', 'draw', 'type'] as const;
export const CATEGORIES = ['entrance', 'emphasis', 'exit', 'path'] as const;
const FORBIDDEN_MEMBERS = ['code', 'lib'] as const;

/** CSS functions a preset value may call. Nothing that fetches (url, image-set, image, src). */
const CSS_FUNCTIONS = new Set([
  'var', 'calc', 'min', 'max', 'clamp',
  'blur', 'brightness', 'contrast', 'drop-shadow', 'grayscale', 'hue-rotate', 'invert', 'opacity',
  'saturate', 'sepia',
  'inset', 'circle', 'ellipse', 'polygon', 'rect', 'xywh',
  'rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color', 'color-mix',
  'cubic-bezier', 'steps', 'linear',
]);
/** A {expr} template slot (B1.2 evaluates it); its braces are the only braces a value may hold. */
const TEMPLATE = /\{[\w.\s+\-*/%(),]*\}/g;

const UNSAFE_CSS: readonly [RegExp, string][] = [
  [/url\s*\(/i, 'url() is not allowed'],
  [/expression\s*\(/i, 'expression() is not allowed'],
  [/javascript:/i, 'javascript: is not allowed'],
  [/@import/i, '@import is not allowed'],
  [/\\/, 'backslash escapes are not allowed'],
  [/</, '"<" is not allowed'],
  [/;/, '";" is not allowed'],
  [/var\(\s*(?!--[A-Za-z0-9_-]+\s*\))/i, 'var() only takes a --slug token'],
  [/["']/, 'quotes are not allowed'],
  [/[\n\r]/, 'line breaks are not allowed'],
  [/>/, '">" is not allowed'],
];

function functionProblem(bare: string): string | null {
  const names = [...bare.matchAll(/([A-Za-z_-][\w-]*)\s*\(/g)].map(m => m[1]!.toLowerCase());
  const bad = names.find(n => !CSS_FUNCTIONS.has(n));
  return bad === undefined ? null : `${bad}() is not allowed`;
}

/**
 * Why a CSS-bound string is unsafe, or null when it is safe. Stricter than edit-html's
 * checkStyleValue: no quotes at all, and braces only around {expr} template slots, so a value
 * can never end its declaration, rule or attribute.
 */
export function cssProblem(value: string): string | null {
  const hit = UNSAFE_CSS.find(([re]) => re.test(value));
  if (hit) return hit[1];
  const bare = value.replace(TEMPLATE, '0');
  if (/[{}]/.test(bare)) return 'braces are only allowed around {expr} templates';
  return functionProblem(bare);
}

const SafeCss = z.string().max(MAX_EXPR).superRefine((s, ctx) => {
  const problem = cssProblem(s);
  if (problem) ctx.addIssue({ code: 'custom', message: problem });
});
const Seconds = z.number().finite().min(0).max(MAX_SECONDS);
/** A number, or an expression string evaluated by the expander (B1.2). */
const NumOrExpr = z.union([Seconds, SafeCss]);
/** Descendant or child class steps only, so a call can never escape its target. */
export const SUB_SELECTOR = /^(?:\s*>?\s*\.[a-z0-9-]+)+$/;
export const MAX_SUB = 64;
const SubSelector = z.string().max(MAX_SUB).regex(SUB_SELECTOR, 'sub is a descendant class suffix like " .w"');
/** A preset or param id: a lowercase slug. Also the sidecar's guard against path traversal through an id. */
export const PRESET_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const Slug = z.string().regex(PRESET_ID, 'ids are lowercase slugs like "fly-in"');
const Ident = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'field names are identifiers like "x"');
const Label = z.string().max(MAX_LABEL).optional();

/**
 * A record capped at max keys. The raw object is checked before zod builds the record, because
 * zod silently drops an own __proto__ key; reserved keys are reported instead.
 */
function cappedRecord<K extends z.ZodString, V extends z.ZodType>(key: K, value: V, max: number) {
  return z.unknown().superRefine((raw, ctx) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return;
    const keys = Object.keys(raw);
    if (keys.length > max) ctx.addIssue({ code: 'custom', message: `at most ${max} entries are allowed` });
    for (const k of keys.filter(k => (RESERVED_KEYS as readonly string[]).includes(k)))
      ctx.addIssue({ code: 'custom', path: [k], message: `"${k}" is a reserved name` });
  }).pipe(z.record(key, value));
}

const KfValue = z.union([z.number().finite(), SafeCss]).optional();
const Keyframe = z.strictObject({
  ...Object.fromEntries(KEYFRAME_PROPS.map(p => [p, KfValue])),
  /** WAAPI offsets are numbers in 0..1; Element.animate throws on anything else. */
  offset: z.number().min(0).max(1).optional(),
});

const NumberParam = z.strictObject({
  type: z.literal('number'), label: Label,
  default: z.number().finite(), min: z.number().finite().optional(), max: z.number().finite().optional(),
  step: z.number().finite().positive().optional(),
}).superRefine((p, ctx) => {
  if ((p.min !== undefined && p.default < p.min) || (p.max !== undefined && p.default > p.max))
    ctx.addIssue({ code: 'custom', path: ['default'], message: 'default is outside min..max' });
});
const EnumParam = z.strictObject({
  type: z.literal('enum'), label: Label, default: z.string(),
  values: cappedRecord(Slug, cappedRecord(Ident, z.number().finite(), MAX_ENUM_FIELDS), MAX_ENUM_VALUES),
}).superRefine((p, ctx) => {
  if (!Object.hasOwn(p.values, p.default))
    ctx.addIssue({ code: 'custom', path: ['default'], message: `default "${p.default}" is not among the values` });
});
const ColorParam = z.strictObject({ type: z.literal('color'), label: Label, default: SafeCss });
export const ParamSchema = z.discriminatedUnion('type', [NumberParam, EnumParam, ColorParam]);

export const CallSchema = z.strictObject({
  fn: z.enum(CALL_FNS),
  /** Selector suffix appended to the target, e.g. " .w" for per-word calls. */
  sub: SubSelector.optional(),
  at: NumOrExpr.default(0),
  dur: NumOrExpr,
  ease: SafeCss.optional(),
  stagger: NumOrExpr.optional(),
  /** Sample the preset's motion path into translate keyframes (B1.5). */
  path: z.boolean().optional(),
  kf: z.array(Keyframe).min(1).max(MAX_KEYFRAMES),
}).superRefine((c, ctx) => {
  if (c.stagger !== undefined && c.fn !== 'anim')
    ctx.addIssue({ code: 'custom', path: ['stagger'], message: 'stagger is only allowed on anim calls' });
  const offsets = c.kf.map((k, i) => [i, k.offset] as const).filter(([, o]) => o !== undefined);
  offsets.slice(1).forEach(([i, o], n) => {
    if (o! < offsets[n]![1]!)
      ctx.addIssue({ code: 'custom', path: ['kf', i, 'offset'], message: 'offsets must not decrease' });
  });
});

/** Step params read by the motion-path sampler (B1.5, B7.6) rather than the expression scope. */
export const PATH_PARAMS = ['points', 'd', 'return'] as const;
export const isPathParam = (name: string): boolean => (PATH_PARAMS as readonly string[]).includes(name);

export const PresetSchema = z.strictObject({
  format: z.literal(PRESET_FORMAT),
  id: Slug,
  name: z.string().min(1).max(80),
  category: z.enum(CATEGORIES),
  description: z.string().max(500).optional(),
  dur: z.number().finite().positive().max(MAX_SECONDS),
  params: cappedRecord(Slug, ParamSchema, MAX_PARAMS).default({}),
  calls: z.array(CallSchema).min(1).max(MAX_CALLS),
  /** Who made it; stamped by B9.2. */
  made: z.enum(['app', 'claude']).optional(),
}).superRefine((p, ctx) => {
  if (!p.calls.some(c => c.path)) return;
  Object.keys(p.params).filter(isPathParam).forEach(name =>
    ctx.addIssue({ code: 'custom', path: ['params', name], message: `${name} is read by the motion path` }));
});

export type Preset = z.infer<typeof PresetSchema>;
export type PresetCall = z.infer<typeof CallSchema>;
export type PresetParam = z.infer<typeof ParamSchema>;
export interface ParsedPreset { preset: Preset | null; problems: string[] }

const joinPath = (path: readonly PropertyKey[]): string => path.map(String).join('.') || 'preset';

function issueProblems(issue: z.core.$ZodIssue): string[] {
  if (issue.code === 'invalid_key')
    return [`${joinPath(issue.path)}: ${issue.issues[0]?.message ?? issue.message}`];
  if (issue.code !== 'unrecognized_keys') return [`${joinPath(issue.path)}: ${issue.message}`];
  return issue.keys.map(key => {
    const at = joinPath([...issue.path, key]);
    if (key === 'transform') return `${at}: use translate, rotate and scale, never transform`;
    if (issue.path.length === 0 && (FORBIDDEN_MEMBERS as readonly string[]).includes(key))
      return `${at}: presets are declarative, so "${key}" members are not allowed`;
    return `${at}: unknown property`;
  });
}

/** Validates a raw sage-preset/1 document. problems are "path: message" strings. */
export function parsePreset(raw: unknown): ParsedPreset {
  const result = PresetSchema.safeParse(raw);
  if (result.success) return { preset: result.data, problems: [] };
  return { preset: null, problems: result.error.issues.flatMap(issueProblems) };
}
