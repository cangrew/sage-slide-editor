// The Build section of the sidecar protocol (packages/sidecar/src/protocol.ts, docs/rpc.md
// "Build"): reading one element of the open talk, adding image bytes to its assets/, and
// talk.compose turning an insert or id intent into exact EditParams. Failures are EditFailed with a data.code. Fixtures: tests/rpc/build/*.json.

import { z } from 'zod';
import type * as W from '../../sidecar/src/protocol.ts';
import type { SidecarClient } from './sidecar-client.ts';

export type ElementParams = W.ElementParams;
export type ElementBuild = W.ElementBuild;
export type ElementResult = W.ElementResult;
export type AssetsAddParams = W.AssetsAddParams;
export type AssetsAddResult = W.AssetsAddResult;
export type ComposeParams = W.ComposeParams;
export type ComposeResult = W.ComposeResult;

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

export const composeParamsSchema = z.discriminatedUnion('intent', [
  z.object({
    intent: z.literal('insert'), kind, beat: str, root: str.exactOptional(),
    box: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).exactOptional(),
    from: point.exactOptional(), to: point.exactOptional(), head: z.enum(['end', 'both', 'none']).exactOptional(), at: point.exactOptional(),
    text: str.exactOptional(), src: str.exactOptional(), alt: str.exactOptional(), natural: z.object({ w: positive, h: positive }).exactOptional(), made,
  }),
  z.object({ intent: z.literal('id'), root: str, kind, made }),
]) satisfies z.ZodType<ComposeParams>;

/** The composed batch; its steps are checked by the sidecar, so they pass through as {op, args}. */
export const composeResultSchema = z.object({
  op: z.object({
    op: z.literal('batch'),
    args: z.object({ title: str, ops: z.array(z.object({ op: str, args: z.looseObject({}) })) }),
  }).exactOptional(),
  ids: z.array(str),
});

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

/** Turns an insert or id intent into EditParams (apply with talk.edit) or a fresh id; made is always 'app'. */
export function compose(client: BuildClient, p: ComposeParams): Promise<ComposeResult> {
  return client.call(Method.compose, composeResultSchema, p) as Promise<ComposeResult>;
}
