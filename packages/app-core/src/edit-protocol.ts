// Editing (Phase 3): talk.edit and talk.revert. Mirrors the "Editing" section of
// packages/sidecar/src/protocol.ts and docs/rpc.md (port of EditProtocol.swift). The app keeps
// the undo stack of inverses; the sidecar applies them and refuses one whose files changed
// since (EditConflict).
//
// An op is its wire form, `{op, args}`. Optional members keep the three states Swift spells
// with Settable: absent (leave alone), null (remove), or a value (set).

import { z } from 'zod';
import type * as W from '../../sidecar/src/protocol.ts';
import { diagnostic, wireHold } from './sidecar-protocol.ts';

export type EditOp = W.EditParams;
export type EditOpName = W.EditOpName;
export type LeafEditOp = W.LeafEditParams;
export type LeafOpName = W.LeafOpName;
export type EditArgs<K extends EditOpName> = W.EditOps[K];
export type StyleArgs = W.StyleArgs;
export type WirePatch = W.WirePatch;
export type Inverse = W.Inverse;
export type EditResult = W.EditResult;
export type StretchSkip = W.StretchSkip;
export type NewBeat = W.EditOps['insertBeat']['beat'];
export type BeatProps = W.EditOps['setBeat']['props'];
export type ChapterProps = W.EditOps['setChapter']['props'];
/** setAttr's value: a string, a bare attribute (true), or removal (null). */
export type AttrValue = W.EditOps['setAttr']['value'];
/** setSvgAttrs' value: a number, a string, or removal (null). */
export type SvgAttrValue = W.EditOps['setSvgAttrs']['attrs'][string];
/** reorderElement's target: a direction, or the sibling index to take. */
export type StackTo = W.StackTo;
/** A CSS value for setStyle: a px number or a raw CSS string. */
export type StyleValue = number | string;

export const EDIT_OP_NAMES: readonly EditOpName[] = [
  'setText', 'setStyle', 'setAttr', 'setSvgAttrs', 'insertSvgElement', 'deleteSvgParts', 'setArrow', 'deleteElement', 'reorderElement', 'insertBeat', 'deleteBeat', 'duplicateBeat', 'moveBeat',
  'setHold', 'setNotes', 'setBuilds', 'stretchBeat', 'setBeat', 'setChapter', 'groupElements', 'ungroupElement', 'insertElement', 'pasteElement', 'batch',
];

/** The sidecar's MAX_BATCH_OPS: a batch holds 1 to 200 steps. */
export const MAX_BATCH_OPS = 200;
/** The sidecar's MAX_PASTE_HTML: a pasted element's html is at most 256 KB (UTF-8). */
export const MAX_PASTE_HTML = 256 * 1024;
export const pasteHtml = z.string().refine((s) => new TextEncoder().encode(s).length <= MAX_PASTE_HTML, 'at most 256 KB');

/** The most keys one deleteSvgParts takes: core's MAX_DELETE_KEYS (rpc-fixtures.test ties the two). */
export const MAX_DELETE_KEYS = 200;
const str = z.string();
const opt = <T extends z.ZodType>(t: T) => t.exactOptional();
const settable = <T extends z.ZodType>(t: T) => t.nullable().exactOptional();
const styleValue = z.union([z.number(), z.string()]);
const arrowPoint = z.object({ x: z.number(), y: z.number() });
const arrowHead = z.enum(['end', 'both', 'none']);
const arrowWidth = z.number().min(1).max(24);
const stackTo = z.union([z.enum(['front', 'back', 'forward', 'backward']), z.object({ index: z.number().int().min(0) })]) satisfies z.ZodType<StackTo>;

export const styleArgsSchema = z.object({
  left: settable(styleValue), top: settable(styleValue), width: settable(styleValue), height: settable(styleValue),
  fontSize: settable(styleValue), color: settable(str), textAlign: settable(str), fontWeight: settable(styleValue),
  fontStyle: settable(str), fontFamily: settable(str), textDecoration: settable(str), position: settable(str),
  background: settable(str), borderColor: settable(str), borderWidth: settable(styleValue), borderStyle: settable(str),
  borderRadius: settable(styleValue), opacity: settable(styleValue), zIndex: settable(styleValue),
}) satisfies z.ZodType<StyleArgs>;

// zod's record drops a "__proto__" key silently, so refuse prototype keys before it, as the
// sidecar checker does (a member whose id is one of them cannot be grouped or ungrouped).
const PROTO_KEYS: readonly string[] = ['__proto__', 'constructor', 'prototype'];
const noProtoKeys = (v: unknown) => typeof v !== 'object' || v === null || !PROTO_KEYS.some((k) => Object.hasOwn(v, k));
const childMap = z.unknown().refine(noProtoKeys, 'prototype key').pipe(z.record(str, z.object({ left: z.number(), top: z.number() })));

const op = <K extends EditOpName, A extends z.ZodType<EditArgs<K>>>(name: K, args: A) =>
  z.object({ op: z.literal(name), args });

/** A batch step: any op but batch, so zod refuses a nested batch. */
export const leafEditOpSchema = z.discriminatedUnion('op', [
  op('setText', z.object({ id: str, html: str, scene: opt(str) })),
  op('setStyle', z.object({ id: str, style: styleArgsSchema, scene: opt(str) })),
  op('setAttr', z.object({ id: str, name: str, value: z.union([str, z.literal(true), z.null()]), scene: opt(str) })),
  op('setSvgAttrs', z.object({ id: str, attrs: z.record(str, z.union([z.number(), str, z.null()])).refine((a) => Object.keys(a).length > 0, 'attrs is empty'), scene: opt(str) })),
  op('insertSvgElement', z.object({
    parent: str, tag: str, attrs: opt(z.record(str, z.union([z.number(), str, z.null()]))), text: opt(str),
    index: opt(z.number().int()), scene: opt(str),
  })),
  op('setArrow', z.object({
    id: str, from: arrowPoint, to: arrowPoint, head: opt(arrowHead), width: opt(arrowWidth), scene: opt(str),
  })),
  op('deleteElement', z.object({ id: str, scene: opt(str) })),
  op('reorderElement', z.object({ id: str, to: stackTo, scene: opt(str) })),
  op('deleteSvgParts', z.object({ keys: z.array(str).min(1).max(MAX_DELETE_KEYS), scene: opt(str) })),
  op('insertBeat', z.object({
    chapter: str, index: z.number().int(),
    beat: z.object({ id: str, label: str, notes: opt(str), hold: opt(z.number()) }),
  })),
  op('deleteBeat', z.object({ ref: str })),
  op('duplicateBeat', z.object({ ref: str, newId: str, label: opt(str) })),
  op('moveBeat', z.object({ ref: str, chapter: str, index: z.number().int() })),
  op('setHold', z.object({ ref: str, hold: z.number().nullable() })),
  op('setNotes', z.object({ ref: str, notes: str.nullable() })),
  // Steps keep every key; the sidecar checks their shape (checkBuildStep).
  op('setBuilds', z.object({ ref: str, builds: z.array(z.looseObject({ sel: str, t: opt(z.number()) })).nullable() })),
  op('stretchBeat', z.object({ ref: str, factor: z.number() })),
  op('setBeat', z.object({ ref: str, props: z.object({ label: opt(str), backup: settable(z.boolean()), dark: settable(z.boolean()) }) })),
  op('setChapter', z.object({
    chapter: str,
    props: z.object({ label: opt(str), dark: settable(z.boolean()), private: settable(z.boolean()), backup: settable(z.boolean()) }),
  })),
  op('groupElements', z.object({
    ids: z.array(str).min(1), id: str,
    box: z.object({ left: z.number(), top: z.number(), width: z.number().nonnegative(), height: z.number().nonnegative() }),
    children: childMap,
    made: opt(z.enum(['app', 'claude'])), scene: opt(str),
  })),
  op('ungroupElement', z.object({ id: str, children: childMap, scene: opt(str) })),
  op('insertElement', z.object({
    kind: z.enum(['text', 'box', 'ellipse', 'image', 'arrow']), root: str, id: str.regex(/^[^\s>]+$/),
    box: opt(z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })),
    arrow: opt(z.object({ from: arrowPoint, to: arrowPoint, head: opt(arrowHead), width: opt(arrowWidth) })),
    text: opt(str), src: opt(str), alt: opt(str), made: opt(z.enum(['app', 'claude'])),
  }).refine((a) => (a.kind === 'arrow' ? a.arrow !== undefined && a.box === undefined : a.box !== undefined && a.arrow === undefined),
    'an arrow takes arrow {from, to} and no box; every other kind a box and no arrow')),
  op('pasteElement', z.object({ id: str, root: str, html: pasteHtml, dx: z.number(), dy: z.number(), made: opt(z.enum(['app', 'claude'])) })),
]) satisfies z.ZodType<LeafEditOp>;

/** A batch title: not empty or whitespace only, the rule the sidecar checker applies. */
const nonBlank = str.refine((s) => s.trim().length > 0, 'expected a non-empty string');

export const editOpSchema = z.discriminatedUnion('op', [
  ...leafEditOpSchema.options,
  op('batch', z.object({ title: nonBlank, ops: z.array(leafEditOpSchema).min(1).max(MAX_BATCH_OPS) })),
]) satisfies z.ZodType<EditOp>;

export const wirePatchSchema = z.object({
  file: str,
  range: z.tuple([z.number().int(), z.number().int()]),
  newText: str,
}) satisfies z.ZodType<WirePatch>;

export const inverseSchema = z.object({
  patches: z.array(wirePatchSchema),
  digests: z.record(str, str),
}) satisfies z.ZodType<Inverse>;

export const editResultSchema = z.object({
  inverse: inverseSchema,
  changed: z.array(str),
  ok: z.boolean(),
  diagnostics: z.array(diagnostic),
  holds: opt(z.array(wireHold)),
  stretch: opt(z.object({
    stretched: z.number().int(),
    skipped: z.array(z.object({ file: str, line: z.number().int(), col: z.number().int(), call: str, reason: str })),
  })),
  assigned: opt(str),
}) satisfies z.ZodType<EditResult>;

export const emptyInverse = (): Inverse => ({ patches: [], digests: {} });
export const isEmptyInverse = (inv: Inverse): boolean => inv.patches.length === 0;

const LAYOUT_KEYS = ['left', 'top', 'width', 'height', 'fontSize', 'position'] as const;
const TEXT_KEYS = ['color', 'textAlign', 'fontWeight', 'fontStyle', 'fontFamily', 'textDecoration'] as const;
const has = (s: StyleArgs, k: keyof StyleArgs) => s[k] !== undefined;

/** True when only text-formatting keys are set. */
export function isTextFormat(s: StyleArgs): boolean {
  return LAYOUT_KEYS.every((k) => !has(s, k)) && TEXT_KEYS.some((k) => has(s, k));
}

/** The undo menu's name for a style change. */
export function styleTitle(s: StyleArgs): string {
  if (has(s, 'width') || has(s, 'height')) return 'Resize';
  if (has(s, 'fontSize')) return 'Font Size';
  if (has(s, 'left') || has(s, 'top')) return 'Move';
  const names: [keyof StyleArgs, string][] = [
    ['fontFamily', 'Font'], ['color', 'Text Color'], ['textAlign', 'Alignment'], ['fontWeight', 'Bold'],
    ['fontStyle', 'Italic'], ['textDecoration', 'Underline'], ['background', 'Fill'], ['borderColor', 'Border'],
    ['borderWidth', 'Border'], ['borderStyle', 'Border'], ['borderRadius', 'Corner Radius'], ['opacity', 'Opacity'],
    ['zIndex', 'Arrange'],
  ];
  return names.find(([k]) => has(s, k))?.[1] ?? 'Style';
}

export interface PxStyle {
  left?: number; top?: number; width?: number; height?: number; fontSize?: number;
  /** A CSS position value to set with them. */
  position?: string;
}

/** Pixel values; a key left out leaves that property alone. */
export function styleArgsPx(px: PxStyle): StyleArgs {
  return Object.fromEntries(Object.entries(px).filter(([, v]) => v !== undefined)) as StyleArgs;
}

/** The element an element op (setText, setStyle, setAttr, setSvgAttrs, setArrow, deleteElement, reorderElement, insertElement) edits or creates: an id or an address; pasteElement's new id. */
export function editOpElementId(e: EditOp): string | undefined {
  return e.op === 'setText' || e.op === 'setStyle' || e.op === 'setAttr' || e.op === 'setSvgAttrs' || e.op === 'setArrow' || e.op === 'deleteElement' || e.op === 'reorderElement' || e.op === 'insertElement' || e.op === 'pasteElement' ? e.args.id : undefined;
}

const SVG_RESIZE = ['width', 'height', 'r', 'rx', 'ry'];
const SVG_MOVE = ['x', 'y', 'cx', 'cy', 'x1', 'y1', 'x2', 'y2', 'transform'];

/** The undo menu's name for an SVG attribute change. It looks only at key names (Swift: svgAttrsTitle), so a
 *  merged `transform` reads Move and a `d` or `points` rewrite reads Edit Shape. */
export function svgAttrsTitle(attrs: Readonly<Record<string, SvgAttrValue>>): string {
  if (SVG_RESIZE.some((k) => k in attrs)) return 'Resize';
  if (SVG_MOVE.some((k) => k in attrs)) return 'Move';
  return 'Edit Shape';
}

const TITLES: Record<LeafOpName, string> = {
  setText: 'Edit Text', setStyle: 'Style', setAttr: 'Set Attribute', setSvgAttrs: 'Edit Shape', insertSvgElement: 'Insert Shape', deleteSvgParts: 'Delete Shapes', setArrow: 'Edit Arrow', deleteElement: 'Delete', reorderElement: 'Arrange', insertBeat: 'Insert Beat', deleteBeat: 'Delete Beat',
  duplicateBeat: 'Duplicate Beat', moveBeat: 'Move Beat', setHold: 'Set Hold', setNotes: 'Edit Notes', setBuilds: 'Timing',
  stretchBeat: 'Stretch Beat', setBeat: 'Beat Settings', setChapter: 'Chapter Settings', groupElements: 'Group', ungroupElement: 'Ungroup',
  insertElement: 'Insert', pasteElement: 'Paste',
};

/** The undo menu's name for this edit ("Undo Move", "Undo Set Hold"). */
export function editOpTitle(e: EditOp): string {
  if (e.op === 'setStyle') return styleTitle(e.args.style);
  if (e.op === 'setAttr') return e.args.name === 'src' ? 'Replace Image' : 'Set Attribute';
  if (e.op === 'setSvgAttrs') return svgAttrsTitle(e.args.attrs);
  if (e.op === 'batch') return e.args.title;
  return TITLES[e.op];
}

// Client calls (Swift: the SidecarClient extension in EditProtocol.swift).

interface EditClient {
  call<R>(method: string, schema: z.ZodType<R>, params?: unknown, options?: { timeoutMs?: number }): Promise<R>;
}
const EDIT_TIMEOUT_MS = 120_000;

/** talk.edit: applies one edit and rebuilds (the build can take a while on a large talk). */
export function edit(client: EditClient, e: EditOp): Promise<EditResult> {
  return client.call('talk.edit', editResultSchema, e, { timeoutMs: EDIT_TIMEOUT_MS });
}

/** talk.revert: applies an inverse; rejects with a remote editConflict if a file changed since. */
export function revert(client: EditClient, inverse: Inverse): Promise<EditResult> {
  return client.call('talk.revert', editResultSchema, inverse, { timeoutMs: EDIT_TIMEOUT_MS });
}
