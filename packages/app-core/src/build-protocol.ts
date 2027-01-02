// The Build section of the sidecar protocol (packages/sidecar/src/protocol.ts, docs/rpc.md
// "Build"): reading one element of the open talk, adding image bytes to its assets/, and
// talk.compose turning an insert, id, delete, duplicate, connect or arrowToConnector intent into exact EditParams. Failures are EditFailed with a data.code. Fixtures: tests/rpc/build/*.json.

import { z } from 'zod';
import { leafEditOpSchema, pasteHtml } from './edit-protocol.ts';
import type * as W from '../../sidecar/src/protocol.ts';
import type { SidecarClient } from './sidecar-client.ts';

export type ElementParams = W.ElementParams;
export type ElementBuild = W.ElementBuild;
export type ElementResult = W.ElementResult;
export type AssetsAddParams = W.AssetsAddParams;
export type AssetsAddResult = W.AssetsAddResult;
export type ComposeParams = W.ComposeParams;
export type ComposeResult = W.ComposeResult;
export type ComposeDeleteResult = W.ComposeDeleteResult;

export const Method = {
  element: 'talk.element',
  addAsset: 'assets.add',
  compose: 'talk.compose',
} as const satisfies Record<string, W.BuildMethodName>;
export const ALL_METHODS: readonly W.BuildMethodName[] = Object.values(Method);

const str = z.string();
const positive = z.number().positive();

export const elementParamsSchema = z.object({ id: str }) satisfies z.ZodType<ElementParams>;

export const elementBuildSchema = z.object({
  beat: str,
  index: z.number().int().nonnegative(),
  step: z.looseObject({ sel: str }),
}) satisfies z.ZodType<ElementBuild>;

export const elementResultSchema = z.object({
  scene: str,
  root: str,
  html: str,
  ids: z.array(str),
  made: z.enum(['app', 'claude']).nullable(),
  builds: z.array(elementBuildSchema),
}) satisfies z.ZodType<ElementResult>;

export const assetsAddParamsSchema = z.object({ name: str, data: str }) satisfies z.ZodType<AssetsAddParams>;

export const assetsAddResultSchema = z.object({
  path: str,
  width: positive,
  height: positive,
  existed: z.boolean(),
}) satisfies z.ZodType<AssetsAddResult>;

const point = z.object({ x: z.number(), y: z.number() });
const kind = z.enum(['text', 'box', 'ellipse', 'image', 'arrow']);
const made = z.literal('app').exactOptional();
/** The sidecar's element id rule: at most 128 chars (packages/sidecar/src/protocol.ts ELEMENT_ID). */
export const ELEMENT_ID = /^[A-Za-z_][A-Za-z0-9_-]{0,127}$/;
const elementId = str.regex(ELEMENT_ID);
/** An id-less element's address, as core parseAddress reads it. */
const address = str.regex(/^[^>]+(?:>[a-z][a-z0-9-]*(?:\.[A-Za-z_][\w-]*)?(?::\d+)?)+$/);
const index = z.number().int().nonnegative();
const end = z.enum(['from', 'to']);
/** Fields only some kinds take, as the sidecar checker rules them. */
const ONLY: readonly [readonly string[], (k: string) => boolean, string][] = [
  [['from', 'to', 'head'], (k) => k === 'arrow', 'only an arrow takes from, to and head'],
  [['box', 'natural'], (k) => k !== 'arrow', 'an arrow takes no box or natural'],
  [['src', 'alt'], (k) => k === 'image', 'only an image takes src and alt'],
  [['text'], (k) => k === 'text', 'only a text takes text'],
];

export const composeParamsSchema = z.discriminatedUnion('intent', [
  z.strictObject({
    intent: z.literal('insert'), kind, beat: str, root: elementId.exactOptional(),
    box: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).exactOptional(),
    from: point.exactOptional(), to: point.exactOptional(), head: z.enum(['end', 'both', 'none']).exactOptional(), at: point.exactOptional(),
    text: str.exactOptional(), src: str.exactOptional(), alt: str.exactOptional(), natural: z.object({ w: positive, h: positive }).exactOptional(), made,
  }),
  z.strictObject({ intent: z.literal('id'), root: elementId, kind: z.enum([...kind.options, 'group']), made }),
  z.strictObject({ intent: z.literal('delete'), ids: z.array(z.union([elementId, address])).min(1), made }),
  z.strictObject({
    intent: z.literal('duplicate'), ids: z.array(elementId).min(1).max(200).exactOptional(), html: pasteHtml.exactOptional(), root: elementId.exactOptional(),
    dx: z.number().exactOptional(), dy: z.number().exactOptional(), steps: z.boolean().exactOptional(), made,
  }),
  z.strictObject({
    intent: z.literal('connect'), beat: str, root: elementId, from: elementId.exactOptional(), to: elementId.exactOptional(),
    anchors: z.strictObject({ from: str.exactOptional(), to: str.exactOptional() }), d: str,
    heads: z.array(end).refine((h) => new Set(h).size === h.length, 'each end once'), route: str.exactOptional(), made,
  }),
  z.strictObject({
    intent: z.literal('arrowToConnector'), id: elementId, from: elementId.exactOptional(), to: elementId.exactOptional(),
    anchors: z.strictObject({ from: str.exactOptional(), to: str.exactOptional() }), d: str,
    heads: z.array(end).refine((h) => new Set(h).size === h.length, 'each end once'), route: str.exactOptional(), made,
  }),
]).superRefine((p, ctx) => {
  if ((p.intent === 'connect' || p.intent === 'arrowToConnector') && p.from === undefined && p.to === undefined) ctx.addIssue({ code: 'custom', message: 'a connector needs from or to' });
  if (p.intent === 'duplicate' && (p.ids ? p.html !== undefined : p.html === undefined || p.root === undefined)) {
    ctx.addIssue({ code: 'custom', message: 'a duplicate takes ids or html with a root' });
  }
  if (p.intent !== 'insert') return;
  for (const [keys, ok, message] of ONLY) if (!ok(p.kind) && keys.some((k) => k in p)) ctx.addIssue({ code: 'custom', message });
  if (p.kind === 'image' && p.src === undefined) ctx.addIssue({ code: 'custom', path: ['src'], message: 'an image needs a src' });
}) satisfies z.ZodType<ComposeParams>;

const composedBatch = z.object({ op: z.literal('batch'), args: z.object({ title: str, ops: z.array(leafEditOpSchema) }) });
const jsRef = z.object({ beat: str, file: str, range: z.tuple([index, index]).refine(([a, b]) => a <= b, 'expected [start, end]'), method: str, sel: str.nullable() });
const stepRef = z.object({ beat: str, index, sel: str });
/** The id an insert, paste or SVG insert creates; none for a connector's wire layer, which only holds them. */
function createdId(o: z.infer<typeof leafEditOpSchema>): unknown[] {
  if (o.op === 'insertElement' || o.op === 'pasteElement') return [o.args.id];
  return o.op === 'insertSvgElement' && o.args.attrs?.class !== 'x-wires' ? [o.args.attrs?.id] : [];
}
/** The composed talk.edit batch, its steps as talk.edit's own schema reads them, and `ids` naming the elements it creates. */
export const composeResultSchema = z.object({ op: composedBatch.exactOptional(), ids: z.array(elementId) }).superRefine((r, ctx) => {
  const created = (r.op?.args.ops ?? []).flatMap(createdId);
  if (r.op && JSON.stringify(created) !== JSON.stringify(r.ids)) ctx.addIssue({ code: 'custom', path: ['ids'], message: 'expected the ids of the new elements' });
}) satisfies z.ZodType<ComposeResult>;
/** A delete's op (a batch, or one deleteElement on an address) and the references it leaves. */
export const composeDeleteResultSchema = z.object({
  op: z.union([composedBatch, z.object({ op: z.literal('deleteElement'), args: z.object({ id: str }) })]),
  jsRefs: z.array(jsRef), stepRefs: z.array(stepRef).exactOptional(),
}) satisfies z.ZodType<ComposeDeleteResult>;

// Client calls.

type BuildClient = Pick<SidecarClient, 'call'>;

/** Reads one element (id without '#'): its scene, outerHTML, maker and build steps. */
export function element(client: BuildClient, id: string): Promise<ElementResult> {
  return client.call(Method.element, elementResultSchema, { id });
}

/** Adds image bytes (base64) to the talk's assets/; the sidecar never reads a path from here. */
export function addAsset(client: BuildClient, p: AssetsAddParams): Promise<AssetsAddResult> {
  return client.call(Method.addAsset, assetsAddResultSchema, p);
}

/** Turns an intent into EditParams (apply with talk.edit) or a fresh id; made is always 'app'. A delete answers with its op and refs. */
export function compose(client: BuildClient, p: Extract<ComposeParams, { intent: 'delete' }>): Promise<ComposeDeleteResult>;
export function compose(client: BuildClient, p: Exclude<ComposeParams, { intent: 'delete' }>): Promise<ComposeResult>;
export function compose(client: BuildClient, p: ComposeParams): Promise<ComposeResult | ComposeDeleteResult> {
  return p.intent === 'delete' ? client.call(Method.compose, composeDeleteResultSchema, p) : client.call(Method.compose, composeResultSchema, p);
}
