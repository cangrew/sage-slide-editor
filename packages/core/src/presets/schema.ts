// presets/schema.ts: the sage-preset/1 format as a zod schema. A preset is declarative data
// (params plus keyframed calls); it never carries code, and every string that reaches CSS
// passes cssProblem. Unknown properties are errors, unlike the permissive talk spine.
import { z } from 'zod';

export const PRESET_FORMAT = 'sage-preset/1' as const;
export const MAX_CALLS = 8;
export const MAX_KEYFRAMES = 32;
export const MAX_SECONDS = 60;
const MAX_EXPR = 256;

/** Animatable keyframe properties. Individual translate, rotate and scale; never transform. */
export const KEYFRAME_PROPS = [
  'offset', 'opacity', 'translate', 'rotate', 'scale', 'filter', 'clipPath', 'draw', 'type',
] as const;
export const CALL_FNS = ['anim', 'draw', 'type'] as const;
export const CATEGORIES = ['entrance', 'emphasis', 'exit', 'path'] as const;
const FORBIDDEN_MEMBERS = ['code', 'lib'] as const;

const UNSAFE_CSS: readonly [RegExp, string][] = [
  [/url\s*\(/i, 'url() is not allowed'],
  [/expression\s*\(/i, 'expression() is not allowed'],
  [/javascript:/i, 'javascript: is not allowed'],
  [/@import/i, '@import is not allowed'],
  [/\\/, 'backslash escapes are not allowed'],
  [/</, '"<" is not allowed'],
  [/;/, '";" is not allowed'],
  [/var\(\s*(?!--[A-Za-z0-9_-]+\s*\))/i, 'var() only takes a --slug token'],
];

/** Why a CSS-bound string is unsafe, or null when it is safe. */
export function cssProblem(value: string): string | null {
  const hit = UNSAFE_CSS.find(([re]) => re.test(value));
  return hit ? hit[1] : null;
}

const SafeCss = z.string().max(MAX_EXPR).superRefine((s, ctx) => {
  const problem = cssProblem(s);
  if (problem) ctx.addIssue({ code: 'custom', message: problem });
});
const Seconds = z.number().finite().min(0).max(MAX_SECONDS);
/** A number, or an expression string evaluated by the expander (B1.2). */
const NumOrExpr = z.union([Seconds, SafeCss]);
/** Descendant or child class steps only, so a call can never escape its target. */
const SubSelector = z.string().max(64)
  .regex(/^(?:\s*>?\s*\.[a-z0-9-]+)+$/, 'sub is a descendant class suffix like " .w"');
const Slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'ids are lowercase slugs like "fly-in"');

const Keyframe = z.strictObject(
  Object.fromEntries(KEYFRAME_PROPS.map(p => [p, z.union([z.number().finite(), SafeCss]).optional()])),
);

const NumberParam = z.strictObject({
  type: z.literal('number'), label: z.string().optional(),
  default: z.number().finite(), min: z.number().finite().optional(), max: z.number().finite().optional(),
  step: z.number().finite().positive().optional(),
}).superRefine((p, ctx) => {
  if ((p.min !== undefined && p.default < p.min) || (p.max !== undefined && p.default > p.max))
    ctx.addIssue({ code: 'custom', path: ['default'], message: 'default is outside min..max' });
});
const EnumParam = z.strictObject({
  type: z.literal('enum'), label: z.string().optional(), default: z.string(),
  values: z.record(Slug, z.record(z.string(), z.number().finite())),
}).superRefine((p, ctx) => {
  if (!Object.hasOwn(p.values, p.default))
    ctx.addIssue({ code: 'custom', path: ['default'], message: `default "${p.default}" is not among the values` });
});
const ColorParam = z.strictObject({ type: z.literal('color'), label: z.string().optional(), default: SafeCss });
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
});

export const PresetSchema = z.strictObject({
  format: z.literal(PRESET_FORMAT),
  id: Slug,
  name: z.string().min(1).max(80),
  category: z.enum(CATEGORIES),
  description: z.string().max(500).optional(),
  dur: z.number().finite().positive().max(MAX_SECONDS),
  params: z.record(Slug, ParamSchema).default({}),
  calls: z.array(CallSchema).min(1).max(MAX_CALLS),
  /** Who made it; stamped by B9.2. */
  made: z.enum(['app', 'claude']).optional(),
});

export type Preset = z.infer<typeof PresetSchema>;
export type PresetCall = z.infer<typeof CallSchema>;
export type PresetParam = z.infer<typeof ParamSchema>;
export interface ParsedPreset { preset: Preset | null; problems: string[] }

const joinPath = (path: readonly PropertyKey[]): string => path.map(String).join('.') || 'preset';

function issueProblems(issue: z.core.$ZodIssue): string[] {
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
