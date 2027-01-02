// Presets in the sidecar protocol (packages/sidecar/src/protocol.ts "Presets"): list, read and
// expand sage-preset/1 documents for the Timing picker and the preset editor, and save, import and
// export them in the personal library (import and export carry text; the main process owns files). The sidecar
// validates documents fully (@sage/core's PresetSchema); these schemas decode the wire shapes.
// Fixtures: tests/rpc/presets/, decoded by preset-protocol.test.ts.

import { z } from 'zod';
import type * as W from '../../sidecar/src/protocol.ts';

export const PRESET_FORMAT = 'sage-preset/1' as const;

export const PresetMethod = {
  list: 'presets.list',
  get: 'presets.get',
  expand: 'presets.expand',
  save: 'presets.save',
  import: 'presets.import',
  export: 'presets.export',
  all: ['presets.list', 'presets.get', 'presets.expand', 'presets.save', 'presets.import', 'presets.export'],
} as const;

export const PresetErrorCode = {
  /** An unknown preset id, a document that is not valid sage-preset/1, or a taken id on save
   *  without replace; data.problems. */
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
export type SaveParams = W.PresetsSaveParams;
export type ImportParams = W.PresetsImportParams;
export type ExportParams = W.PresetsGetParams;
export type WriteResult = W.PresetsWriteResult;
export type ExportResult = W.PresetsExportResult;

// Limits copied from the sidecar (app-core imports only its types); preset-protocol.test.ts checks they agree.
/** The largest preset text import takes and export gives (the sidecar's MAX_PRESET_TEXT). */
export const MAX_PRESET_TEXT = 64 * 1024;
/** The longest preset id (the sidecar's MAX_PRESET_ID). */
export const MAX_PRESET_ID = 128;
/** A preset id: a lowercase slug like "fly-in" (@sage/core's PRESET_ID). */
export const PRESET_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PRESET_EXT = '.sagepreset';

// Schemas

const str = z.string();
const num = z.number();
const opt = <T extends z.ZodType>(t: T) => t.exactOptional();
const strings = z.array(str);
const numOrStr = z.union([num, str]);
const isPresetId = (s: string) => s.length <= MAX_PRESET_ID && PRESET_ID.test(s);
const presetText = str.refine((t) => new TextEncoder().encode(t).length <= MAX_PRESET_TEXT, 'expected at most 64 KB of text');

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

export const saveParamsSchema = z.object({ doc: z.unknown(), replace: z.boolean() }) satisfies z.ZodType<SaveParams>;
/** Text, never a path: at most MAX_PRESET_TEXT bytes of UTF-8. */
export const importParamsSchema = z.object({ text: presetText }) satisfies z.ZodType<ImportParams>;
export const exportParamsSchema = getParamsSchema satisfies z.ZodType<ExportParams>;
/** save and import: the library preset as written, its id renamed id-2, id-3 on an import clash. */
export const writeResultSchema = z.object({
  id: str, scope: z.literal('library'), doc: presetSchema, path: str,
}).refine((r) => r.doc.id === r.id, 'doc.id must equal id') satisfies z.ZodType<WriteResult>;
/** The main process writes these as a file: filename is <id>.sagepreset, never a path. */
export const exportResultSchema = z.object({
  text: presetText,
  filename: str.refine((f) => f.endsWith(PRESET_EXT) && isPresetId(f.slice(0, -PRESET_EXT.length)), 'expected <id>.sagepreset'),
}) satisfies z.ZodType<ExportResult>;

// Service

/** Presets through the sidecar; the client, or a fake in tests. */
export interface PresetService {
  listPresets(): Promise<ListResult>;
  getPreset(p: GetParams): Promise<GetResult>;
  expandPreset(p: ExpandParams): Promise<ExpandResult>;
  savePreset(p: SaveParams): Promise<WriteResult>;
  importPreset(p: ImportParams): Promise<WriteResult>;
  exportPreset(p: ExportParams): Promise<ExportResult>;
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
    savePreset: (p) => client.call(PresetMethod.save, writeResultSchema, p),
    importPreset: (p) => client.call(PresetMethod.import, writeResultSchema, p),
    exportPreset: (p) => client.call(PresetMethod.export, exportResultSchema, p),
  };
}
