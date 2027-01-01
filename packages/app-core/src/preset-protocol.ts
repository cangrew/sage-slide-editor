// Presets in the sidecar protocol (packages/sidecar/src/protocol.ts "Presets"): list, read and
// expand sage-preset/1 documents for the Timing picker and the preset editor. The sidecar
// validates documents fully (@sage/core's PresetSchema); these schemas decode the wire shapes.
// Fixtures: tests/rpc/presets/, decoded by preset-protocol.test.ts.

import { z } from 'zod';
import type * as W from '../../sidecar/src/protocol.ts';

export const PRESET_FORMAT = 'sage-preset/1' as const;

export const PresetMethod = {
  list: 'presets.list',
  get: 'presets.get',
  expand: 'presets.expand',
  all: ['presets.list', 'presets.get', 'presets.expand'],
} as const;

export const PresetErrorCode = {
  /** An unknown preset id, or a document that is not valid sage-preset/1; data.problems. */
  presetInvalid: -32040,
  all: [-32040],
} as const;

// Types: all from the wire.
export type PresetScope = W.PresetWireScope;
export type PresetSummary = W.PresetSummary;
export type ListResult = W.PresetsListResult;
export type GetParams = W.PresetsGetParams;
export type GetResult = W.PresetsGetResult;
export type Preset = GetResult['doc'];
export type ExpandParams = W.PresetsExpandParams;
export type ExpandResult = W.PresetsExpandResult;
export type LoweredCall = NonNullable<ExpandResult['calls']>[number];

// Schemas

const str = z.string();
const num = z.number();
const opt = <T extends z.ZodType>(t: T) => t.exactOptional();
const strings = z.array(str);
const numOrStr = z.union([num, str]);

export const presetScopeSchema = z.enum(['builtin', 'talk', 'library']) satisfies z.ZodType<PresetScope>;
const categorySchema = z.enum(['entrance', 'emphasis', 'exit', 'path']);
const madeSchema = z.enum(['app', 'claude']);

const paramSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('number'), label: opt(str), default: num, min: opt(num), max: opt(num), step: opt(num) }),
  z.object({ type: z.literal('enum'), label: opt(str), default: str, values: z.record(str, z.record(str, num)) }),
  z.object({ type: z.literal('color'), label: opt(str), default: str }),
]);
const keyframeSchema = z.record(str, numOrStr);
const callSchema = z.object({
  fn: z.enum(['anim', 'draw', 'type']),
  sub: opt(str), at: numOrStr, dur: numOrStr, ease: opt(str), stagger: opt(numOrStr), path: opt(z.boolean()),
  kf: z.array(keyframeSchema),
});

export const presetSchema = z.object({
  format: z.literal(PRESET_FORMAT),
  id: str, name: str, category: categorySchema, description: opt(str), dur: num,
  params: z.record(str, paramSchema), calls: z.array(callSchema), made: opt(madeSchema),
}) satisfies z.ZodType<Preset>;

export const presetSummarySchema = z.object({
  id: str, scope: presetScopeSchema, name: str, category: categorySchema, dur: num,
  description: opt(str), made: opt(madeSchema), path: opt(str),
}) satisfies z.ZodType<PresetSummary>;
export const listResultSchema = z.object({
  presets: z.array(presetSummarySchema), problems: strings, notes: strings,
}) satisfies z.ZodType<ListResult>;
export const getParamsSchema = z.object({ id: str, scope: presetScopeSchema }) satisfies z.ZodType<GetParams>;
export const getResultSchema = z.object({
  id: str, scope: presetScopeSchema, doc: presetSchema, path: opt(str),
}) satisfies z.ZodType<GetResult>;
export const expandParamsSchema = z.object({
  id: opt(str), scope: opt(presetScopeSchema), doc: opt(z.unknown()),
  params: opt(z.record(str, z.unknown())), dur: opt(num),
}) satisfies z.ZodType<ExpandParams>;
/** Shape only: ease, kf values, sub, at and dur are trusted because the sidecar ran checkLoweredCall. */
export const loweredCallSchema = z.object({
  fn: z.enum(['anim', 'draw', 'type', 'in', 'out', 'show', 'hide', 'set']),
  sub: opt(str), at: num, dur: num, kf: z.array(keyframeSchema), ease: opt(str), stagger: opt(num),
  kind: categorySchema, rel: z.array(z.enum(['opacity', 'rotate', 'scale'])),
}) satisfies z.ZodType<LoweredCall>;
export const expandResultSchema = z.object({
  calls: z.array(loweredCallSchema).nullable(), problems: strings,
}) satisfies z.ZodType<ExpandResult>;

// Service (B4.7b adds the writes)

/** Presets through the sidecar; the client, or a fake in tests. */
export interface PresetService {
  listPresets(): Promise<ListResult>;
  getPreset(p: GetParams): Promise<GetResult>;
  expandPreset(p: ExpandParams): Promise<ExpandResult>;
}

/** What `presetService` needs of a SidecarClient. */
export interface PresetClient {
  call<R>(method: string, schema: z.ZodType<R>, params?: unknown, options?: { timeoutMs?: number }): Promise<R>;
}

/** The PresetService a SidecarClient provides. */
export function presetService(client: PresetClient): PresetService {
  return {
    listPresets: () => client.call(PresetMethod.list, listResultSchema),
    getPreset: (p) => client.call(PresetMethod.get, getResultSchema, p),
    expandPreset: (p) => client.call(PresetMethod.expand, expandResultSchema, p),
  };
}
