// protocol.ts — the sidecar's JSON-RPC 2.0 contract (PLAN 2, 12.5). Documented in docs/rpc.md.
//
// Wire: one JSON object per line (NDJSON) on stdin/stdout, UTF-8, '\n' terminated. stderr is
// free-form log text and never carries protocol messages. Ids are integers chosen by the
// requester; both sides may send requests (the Swift app today; the sidecar from Phase 4 on,
// for permission prompts and frame requests). Every result is a JSON object (never null), so
// a response always has an explicit `result` or `error` member after a round trip through
// Swift's Optional-based Codable.
//
// The same shapes are mirrored by the Codable structs in
// apps/mac/Sources/SageTalkCore/SidecarClient.swift, and both sides decode the fixtures in
// tests/rpc/*.json.

import {
  CATEGORIES, CUE_OPTIONS, KEYFRAME_PROPS, LOWERED_FNS, MADE_BY, MAX_DELETE_KEYS, MAX_SECONDS, MAX_SUB, PRESET_ID, PRIMITIVE_KINDS, RELATIVE_PROPS, SUB_SELECTOR,
  checkBuildStep, cssProblem, isUnsafeStyle, parseAddress, parsePreset, parseTheme, styleInRange,
  type CueLock, type CueOptValue, type LoweredCall, type MadeBy, type Preset, type PresetScope, type PrimitiveBox, type PrimitiveKind, type Theme,
} from '@sage/core';

export const JSONRPC = '2.0' as const;
/** Bumped on any incompatible change; reported by app.ping. */
export const PROTOCOL_VERSION = 1 as const;

// ---------------------------------------------------------------------------------------
// Envelopes
// ---------------------------------------------------------------------------------------

export type Id = number;

export interface RequestMessage<M extends string = string, P = unknown> {
  jsonrpc: typeof JSONRPC;
  id: Id;
  method: M;
  params?: P;
}
export interface NotificationMessage<M extends string = string, P = unknown> {
  jsonrpc: typeof JSONRPC;
  method: M;
  params?: P;
}
export interface SuccessResponse<R = unknown> {
  jsonrpc: typeof JSONRPC;
  id: Id;
  result: R;
}
export interface ErrorObject {
  code: number;
  message: string;
  data?: unknown;
}
export interface ErrorResponse {
  jsonrpc: typeof JSONRPC;
  /** null only when the request's id could not be read (parse error, invalid request). */
  id: Id | null;
  error: ErrorObject;
}
export type ResponseMessage<R = unknown> = SuccessResponse<R> | ErrorResponse;
export type Message = RequestMessage | NotificationMessage | ResponseMessage;

// ---------------------------------------------------------------------------------------
// Domain types
// ---------------------------------------------------------------------------------------

/** Mirrors SageTalkCore.TalkFolder.Kind. */
export type TalkKind = 'beatFormat' | 'legacy';

export type Severity = 'error' | 'warning' | 'info';

export interface Diagnostic {
  severity: Severity;
  /** Stable machine code, e.g. 'build-failed', 'missing-file', 'hold-before-motion-end'. */
  code: string;
  message: string;
  /** Talk-relative POSIX path, when the diagnostic is about a file. */
  file?: string;
  /** 'chapter.beat', when the diagnostic is about a beat. */
  beat?: string;
}

/** A hold (checkpoint). Superset of SageTalkCore.Hold {index, at, label, backup}. */
export interface Hold {
  /** 1-based, in film order (matches the engine's ?cplist numbering). */
  index: number;
  /** Absolute film time in seconds. */
  at: number;
  label: string;
  backup: boolean;
  /** 'chapter.beat'. */
  beat: string;
  chapter: string;
  /** True when the hold was computed (auto-hold) rather than authored in talk.json. */
  auto: boolean;
}

export interface BuildResult {
  ok: boolean;
  diagnostics: Diagnostic[];
  /** Wall time of the build in milliseconds. */
  ms: number;
}

export interface LayoutResult {
  holds: Hold[];
  /** Film duration in seconds (last hold + 1). */
  duration: number;
  diagnostics: Diagnostic[];
}

// ---------------------------------------------------------------------------------------
// Methods (app -> sidecar)
// ---------------------------------------------------------------------------------------

export interface OpenParams {
  /** Absolute path of the talk folder. */
  path: string;
  /** Start the folder watcher (default true). */
  watch?: boolean;
}
export interface OpenResult {
  kind: TalkKind;
  /** Canonical absolute path (symlinks resolved). */
  root: string;
  /** file:// URL of the page the canvas loads (build/index.html, or index.html for legacy). */
  filmURL: string;
  /** Present for beatFormat talks. */
  holds?: Hold[];
  /** The build run during open (beatFormat only). */
  build?: BuildResult;
}

export interface PingResult {
  pong: true;
  protocol: typeof PROTOCOL_VERSION;
  version: string;
  pid: number;
}

export interface WatchParams {
  enabled: boolean;
}
export interface WatchResult {
  watching: boolean;
}

/** Empty object result (talk.close, app.shutdown). */
export type Empty = Record<string, never>;

export interface Methods extends EditMethods {
  'app.ping': { params: Empty | undefined; result: PingResult };
  /** Replies, then closes the talk and exits 0. Closing stdin has the same effect. */
  'app.shutdown': { params: Empty | undefined; result: Empty };
  /** Opens a talk folder; closes any talk already open in this sidecar. */
  'talk.open': { params: OpenParams; result: OpenResult };
  'talk.close': { params: Empty | undefined; result: Empty };
  /** Compiles build/index.html. A failed compile is ok:false, not an RPC error. */
  'talk.build': { params: Empty | undefined; result: BuildResult };
  'talk.layout': { params: Empty | undefined; result: LayoutResult };
  /** Turns the folder watcher on or off for the open talk. */
  'talk.watch': { params: WatchParams; result: WatchResult };
}
export type MethodName = keyof Methods;
export type ParamsOf<M extends MethodName> = Methods[M]['params'];
export type ResultOf<M extends MethodName> = Methods[M]['result'];

// ---------------------------------------------------------------------------------------
// Notifications (sidecar -> app)
// ---------------------------------------------------------------------------------------

export type ChangeSource = 'app' | 'external' | 'claude';

export interface ChangedParams {
  /** Talk-relative POSIX paths, sorted, deduplicated. build/, .sage/ and node_modules/ are never reported. */
  paths: string[];
  /** 'app' or 'claude' when every path matches a write the sidecar announced for that author (expected writes); else 'external'. */
  source: ChangeSource;
}

/** 'edit': the build talk.edit / talk.revert ran after writing (see the editing section). */
export type BuildTrigger = 'open' | 'request' | 'change' | 'edit';

export interface BuiltParams extends BuildResult {
  trigger: BuildTrigger;
  /** Fresh hold list after a successful build (beatFormat). */
  holds?: Hold[];
}

export interface Notifications {
  'talk.changed': ChangedParams;
  'talk.built': BuiltParams;
}
export type NotificationName = keyof Notifications;

// ---------------------------------------------------------------------------------------
// Error codes
// ---------------------------------------------------------------------------------------

export const ErrorCode = {
  // JSON-RPC 2.0
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  InternalError: -32603,
  // Sidecar (-32000 to -32099, implementation-defined server errors)
  NotATalk: -32000,
  NoTalkOpen: -32001,
  UnsupportedForKind: -32002,
  ShuttingDown: -32003,
  Timeout: -32004,
  // Editing (see the editing section)
  EditFailed: -32010,
  EditConflict: -32011,
} as const;
export type ErrorCodeName = keyof typeof ErrorCode;

export class RpcError extends Error {
  constructor(public readonly code: number, message: string, public readonly data?: unknown) {
    super(message);
    this.name = 'RpcError';
  }
  toObject(): ErrorObject {
    return this.data === undefined ? { code: this.code, message: this.message } : { code: this.code, message: this.message, data: this.data };
  }
}

export const METHOD_NAMES: readonly MethodName[] = ['app.ping', 'app.shutdown', 'talk.open', 'talk.close', 'talk.build', 'talk.layout', 'talk.watch', 'talk.edit', 'talk.revert'];
export const NOTIFICATION_NAMES: readonly NotificationName[] = ['talk.changed', 'talk.built'];

// ---------------------------------------------------------------------------------------
// Runtime validation (hand-written; no schema dependency). Each returns a list of problems,
// empty when valid. Used by the dispatcher for params and by the fixture tests for everything.
// ---------------------------------------------------------------------------------------

type Problems = string[];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

function keys(v: Record<string, unknown>, at: string, required: string[], optional: string[] = []): Problems {
  const p: Problems = [];
  for (const k of required) if (!(k in v)) p.push(`${at}: missing '${k}'`);
  for (const k of Object.keys(v)) if (!required.includes(k) && !optional.includes(k)) p.push(`${at}: unexpected '${k}'`);
  return p;
}
const want = (ok: boolean, msg: string): Problems => (ok ? [] : [msg]);

export function checkEmpty(v: unknown, at = 'params'): Problems {
  if (v === undefined) return [];
  if (!isObj(v)) return [`${at}: expected an object`];
  return keys(v, at, []);
}

export function checkDiagnostic(v: unknown, at: string): Problems {
  if (!isObj(v)) return [`${at}: expected an object`];
  return [
    ...keys(v, at, ['severity', 'code', 'message'], ['file', 'beat']),
    ...want(v.severity === 'error' || v.severity === 'warning' || v.severity === 'info', `${at}.severity: bad value`),
    ...want(typeof v.code === 'string', `${at}.code: expected a string`),
    ...want(typeof v.message === 'string', `${at}.message: expected a string`),
    ...want(v.file === undefined || typeof v.file === 'string', `${at}.file: expected a string`),
    ...want(v.beat === undefined || typeof v.beat === 'string', `${at}.beat: expected a string`),
  ];
}

export function checkHold(v: unknown, at: string): Problems {
  if (!isObj(v)) return [`${at}: expected an object`];
  return [
    ...keys(v, at, ['index', 'at', 'label', 'backup', 'beat', 'chapter', 'auto']),
    ...want(isInt(v.index) && v.index >= 1, `${at}.index: expected a positive integer`),
    ...want(typeof v.at === 'number' && v.at >= 0, `${at}.at: expected a non-negative number`),
    ...want(typeof v.label === 'string', `${at}.label: expected a string`),
    ...want(typeof v.backup === 'boolean', `${at}.backup: expected a boolean`),
    ...want(typeof v.beat === 'string', `${at}.beat: expected a string`),
    ...want(typeof v.chapter === 'string', `${at}.chapter: expected a string`),
    ...want(typeof v.auto === 'boolean', `${at}.auto: expected a boolean`),
  ];
}

const checkList = (v: unknown, at: string, item: (x: unknown, at: string) => Problems): Problems =>
  Array.isArray(v) ? v.flatMap((x, i) => item(x, `${at}[${i}]`)) : [`${at}: expected an array`];

function checkBuildFields(v: Record<string, unknown>, at: string): Problems {
  return [
    ...want(typeof v.ok === 'boolean', `${at}.ok: expected a boolean`),
    ...checkList(v.diagnostics, `${at}.diagnostics`, checkDiagnostic),
    ...want(typeof v.ms === 'number' && v.ms >= 0, `${at}.ms: expected a non-negative number`),
  ];
}
export function checkBuildResult(v: unknown, at = 'result'): Problems {
  if (!isObj(v)) return [`${at}: expected an object`];
  return [...keys(v, at, ['ok', 'diagnostics', 'ms']), ...checkBuildFields(v, at)];
}

// ---------------------------------------------------------------------------------------
// Editing (Phase 3): talk.edit, talk.revert. Types, op argument shapes and validators.
// The app keeps the undo stack; the sidecar only applies edits and inverses, and refuses an
// inverse whose files changed since it was issued (EditConflict).
// ---------------------------------------------------------------------------------------

/** A byte-range replacement in a talk file ([start, end) UTF-16 offsets, as @sage/core's Patch). */
export interface WirePatch { file: string; range: [number, number]; newText: string }

/** Undoes one edit. `digests`: sha256 (hex) of each touched file as the edit left it. */
export interface Inverse { patches: WirePatch[]; digests: Record<string, string> }

/**
 * Inline-style properties: numbers are px (fontWeight, opacity, zIndex: unitless; rotate: deg), strings are CSS
 * values, null removes. The text keys (color ... textDecoration) take strings only, fontWeight also
 * a number. opacity is 0 to 1, zIndex an integer of 0 or more, borderStyle solid/dashed/dotted/none.
 * rotate is degrees from -360 to 360: a number (written with a deg unit) or a plain deg string.
 */
export interface ArrowPoint { x: number; y: number }
export type ArrowHead = 'end' | 'both' | 'none';
export const ARROW_HEADS: readonly ArrowHead[] = ['end', 'both', 'none'];
export const MIN_ARROW_WIDTH = 1;
export const MAX_ARROW_WIDTH = 24;
/** An insertElement arrow: endpoints in stage px, head (default end) and width (default 2). */
export interface InsertArrow { from: ArrowPoint; to: ArrowPoint; head?: ArrowHead; width?: number }

export interface StyleArgs {
  left?: number | string | null; top?: number | string | null; width?: number | string | null; height?: number | string | null; fontSize?: number | string | null;
  color?: string | null; textAlign?: string | null; fontWeight?: number | string | null; fontStyle?: string | null; fontFamily?: string | null; textDecoration?: string | null;
  /** 'relative' when the canvas moves an object that sat in the page flow. */
  position?: string | null;
  background?: string | null; borderColor?: string | null; borderWidth?: number | string | null; borderStyle?: string | null;
  borderRadius?: number | string | null; opacity?: number | string | null; zIndex?: number | string | null;
  rotate?: number | string | null;
}

/** reorderElement's target: a direction, or the sibling index to take. */
export type StackTo = 'front' | 'back' | 'forward' | 'backward' | { index: number };
/** Names one motion cue in a beat (core CueKey); `text` guards against a stale read. */
export interface CueKeyArgs { method: string; sel: string | null; nth: number; text: string }
/** setCue's changes (core CueSet): absent fields are left alone, a null opts value removes the key. */
export interface CueSetArgs { t?: number; dur?: number; method?: string; opts?: Record<string, number | string | boolean | null> }
/** insertCue's new call (core NewCue): a CUE_OPTIONS method, literal values only. */
export interface NewCueArgs { method: string; sel: string | null; t: number; dur?: number; opts?: Record<string, number | string | boolean> }

/**
 * talk.edit ops and their args. Element ops find the scene holding #id unless `scene` names it.
 * `id` may be an element address (`g1>div.t`: an element without an id under #g1; see core
 * edit-html.ts): the edit gives it an id first, returned as `assigned`.
 */
export interface LeafEditOps {
  setText: { id: string; html: string; scene?: string };
  setStyle: { id: string; style: StyleArgs; scene?: string };
  setAttr: { id: string; name: string; value: string | true | null; scene?: string };
  /** Allowlisted SVG attributes of an SVG part; core checks each name and value. null removes. */
  setSvgAttrs: { id: string; attrs: Record<string, number | string | null>; scene?: string };
  deleteElement: { id: string; scene?: string };
  /** Restack #id among its element siblings: a direction, or the sibling index to take. */
  reorderElement: { id: string; to: StackTo; scene?: string };
  /** Moves the endpoints of the x-arrow #id (stage px); head and width change only when given. */
  setArrow: { id: string; from: ArrowPoint; to: ArrowPoint; head?: ArrowHead; width?: number; scene?: string };
  /**
   * One SVG part (rect, circle, ellipse, line, polyline, polygon, path, g, text, tspan) inside the
   * svg or g `parent` (an id or an address). attrs: allowlisted SVG attributes plus id and class;
   * an id must be unused in every scene of the talk. index: among the parent's element children.
   */
  insertSvgElement: { parent: string; tag: string; attrs?: Record<string, number | string | null>; text?: string; index?: number; scene?: string };
  /** Removes SVG parts or x-wires layers (ids or addresses, 1 to 200) of one scene in one edit. */
  deleteSvgParts: { keys: string[]; scene?: string };
  insertBeat: { chapter: string; index: number; beat: { id: string; label: string; notes?: string; hold?: number } };
  deleteBeat: { ref: string };
  duplicateBeat: { ref: string; newId: string; label?: string };
  moveBeat: { ref: string; chapter: string; index: number };
  setHold: { ref: string; hold: number | null };
  setNotes: { ref: string; notes: string | null };
  /** Replaces the beat's builds array (each step `{sel, t?, effect | preset, ...}`); null removes it. */
  setBuilds: { ref: string; builds: BuildStepArgs[] | null };
  /** Adds or replaces the talk-local preset `id` in talk.json's presets section (a sage-preset/1 doc); null removes it. */
  setPreset: { id: string; preset: Record<string, unknown> | null };
  stretchBeat: { ref: string; factor: number };
  setBeat: { ref: string; props: { label?: string; backup?: boolean | null; dark?: boolean | null } };
  setChapter: { chapter: string; props: { label?: string; dark?: boolean | null; private?: boolean | null; backup?: boolean | null } };
  /**
   * A copy of one element (`html`, at most MAX_PASTE_HTML bytes) as the last child of the
   * .scene element #root, moved by dx, dy px: its id becomes `id`, each descendant id d becomes
   * `${id}-${d}`, and data-made records `made` (default 'app').
   */
  pasteElement: { id: string; root: string; html: string; dx: number; dy: number; made?: 'app' | 'claude' };
  setCue: { ref: string; key: CueKeyArgs; set: CueSetArgs };
  deleteCue: { ref: string; key: CueKeyArgs };
  insertCue: { ref: string; cue: NewCueArgs };
  /**
   * A new x-<kind> element as the last child of the .scene #root; `made` (default 'app') is written as data-made.
   * Kind arrow takes `arrow` and no box; every other kind takes `box` and no arrow.
   */
  insertElement: { kind: PrimitiveKind | 'arrow'; root: string; id: string; box?: PrimitiveBox; arrow?: InsertArrow; text?: string; src?: string; alt?: string; made?: MadeBy };
  /**
   * Wraps sibling elements in `<div id class="x-group" data-made style>`: `box` is the wrapper's
   * box in the parent's coordinates, `children` each member's left and top inside it. `made`
   * records who made it (default app). The scene is the one holding the first member.
   */
  groupElements: {
    ids: string[]; id: string; box: { left: number; top: number; width: number; height: number };
    children: Record<string, { left: number; top: number }>; made?: 'app' | 'claude'; scene?: string;
  };
  /**
   * Removes the wrapper div `id`, keeping its children in its place: `children` gives each
   * child's left and top in the wrapper's parent, one entry per child.
   */
  ungroupElement: { id: string; children: Record<string, { left: number; top: number }>; scene?: string };
}
/** One build step as sent: a string `sel`, an optional `t` >= 0 (checkBuildStep needs it for beat starts), and keys checkBuildStep accepts. */
export type BuildStepArgs = { sel: string; t?: number } & Record<string, unknown>;
export type LeafOpName = keyof LeafEditOps;
export type LeafEditParams = { [K in LeafOpName]: { op: K; args: LeafEditOps[K] } }[LeafOpName];
export const LEAF_OPS: readonly LeafOpName[] = ['setText', 'setStyle', 'setAttr', 'setSvgAttrs', 'insertSvgElement', 'deleteSvgParts', 'setArrow', 'deleteElement', 'reorderElement', 'insertBeat', 'deleteBeat', 'duplicateBeat', 'moveBeat', 'setHold', 'setNotes', 'setBuilds', 'setPreset', 'stretchBeat', 'setBeat', 'setChapter', 'setCue', 'deleteCue', 'insertCue', 'pasteElement', 'insertElement', 'groupElements', 'ungroupElement'];
export const MAX_BATCH_OPS = 200;
export const MAX_PASTE_HTML = 256 * 1024;

/** `batch`: leaf ops applied in order across files as one edit, so one undo (titled `title`) takes them all back. */
export interface EditOps extends LeafEditOps {
  batch: { title: string; ops: LeafEditParams[] };
}
export type EditOpName = keyof EditOps;
/** The most keys one deleteSvgParts takes: core's own bound, so the wire check never drifts from it. */
export { MAX_DELETE_KEYS };
export const EDIT_OPS: readonly EditOpName[] = [...LEAF_OPS, 'batch'];

export type EditParams = { [K in EditOpName]: { op: K; args: EditOps[K] } }[EditOpName];

export interface StretchSkip { file: string; line: number; col: number; call: string; reason: string }

export interface EditResult {
  /** Apply with talk.revert to undo; empty patches when the edit changed nothing. */
  inverse: Inverse;
  /** Talk-relative paths written, sorted. */
  changed: string[];
  /** The rebuild after the write (skipped, ok:true and no diagnostics, when nothing changed). */
  ok: boolean;
  diagnostics: Diagnostic[];
  /** Fresh hold list after a successful rebuild. */
  holds?: Hold[];
  /** stretchBeat only: calls rewritten, and those left alone. */
  stretch?: { stretched: number; skipped: StretchSkip[] };
  /**
   * setText/setStyle/setAttr/setSvgAttrs/reorderElement on an element address (`g1>div.t`, an element without an id):
   * the id the edit gave the element, which the host selects from now on.
   */
  assigned?: string;
}

export interface EditMethods {
  /** Applies one source edit atomically (writes announced to the watcher, so source 'app'), then rebuilds. */
  'talk.edit': { params: EditParams; result: EditResult };
  /** Applies an inverse from a previous talk.edit/talk.revert result. EditConflict if a file changed since. */
  'talk.revert': { params: Inverse; result: EditResult };
}

const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const optStr = (v: unknown) => v === undefined || isStr(v);
const nullable = (ok: (v: unknown) => boolean) => (v: unknown) => v === null || ok(v);
const isBool = (v: unknown) => typeof v === 'boolean';
const isId = (v: unknown) => isStr(v) && /^[^\s>]+$/.test(v);
const isOneOf = (values: readonly string[]) => (v: unknown) => isStr(v) && values.includes(v);

function checkArgsShape(a: unknown, at: string, spec: Record<string, [required: boolean, ok: (v: unknown) => boolean, what: string]>): Problems {
  if (!isObj(a)) return [`${at}: expected an object`];
  const req = Object.keys(spec).filter((k) => spec[k]![0]), opt = Object.keys(spec).filter((k) => !spec[k]![0]);
  const p = keys(a, at, req, opt);
  for (const [k, [, ok, what]] of Object.entries(spec)) if (k in a && !ok(a[k])) p.push(`${at}.${k}: expected ${what}`);
  return p;
}
const propsOf = (allowed: Record<string, (v: unknown) => boolean>) => (v: unknown) =>
  isObj(v) && Object.entries(v).every(([k, x]) => k in allowed && allowed[k]!(x));
// Strings that load a resource or run script are refused here too; core refuses the rest (bad-style).
const safeStr = (v: unknown): v is string => isStr(v) && !isUnsafeStyle(v);
const styleValue = (v: unknown) => v === null || isNum(v) || safeStr(v);
const styleText = nullable((v) => safeStr(v) && v.trim().length > 0);
/** opacity, zIndex and rotate: the same range check as core, for numbers and strings alike. */
const styleRange = (key: string) => nullable((v) => (isNum(v) || safeStr(v)) && styleInRange(key, v));
const isPoint = (v: unknown) => isObj(v) && keys(v, 'point', ['x', 'y']).length === 0 && isNum(v.x) && isNum(v.y);
const isArrowWidth = (v: unknown) => isNum(v) && v >= MIN_ARROW_WIDTH && v <= MAX_ARROW_WIDTH;
const isHead = (v: unknown) => (ARROW_HEADS as readonly unknown[]).includes(v);
const isInsertArrow = (v: unknown) => isObj(v) && keys(v, 'arrow', ['from', 'to'], ['head', 'width']).length === 0 &&
  isPoint(v.from) && isPoint(v.to) && (v.head === undefined || isHead(v.head)) && (v.width === undefined || isArrowWidth(v.width));
const isBox = (v: unknown) => isObj(v) && keys(v, 'box', ['x', 'y', 'w', 'h']).length === 0 && [v.x, v.y, v.w, v.h].every(isNum);
const INSERT_KINDS: readonly string[] = [...PRIMITIVE_KINDS, 'arrow'];
const STYLE_PROPS = {
  left: styleValue, top: styleValue, width: styleValue, height: styleValue, fontSize: styleValue,
  color: styleText, textAlign: styleText, fontWeight: styleValue, fontStyle: styleText, fontFamily: styleText, textDecoration: styleText,
  position: nullable((v) => v === 'relative' || v === 'absolute' || v === 'static'),
  background: styleText, borderColor: styleText, borderWidth: styleValue, borderRadius: styleValue,
  borderStyle: nullable((v) => v === 'solid' || v === 'dashed' || v === 'dotted' || v === 'none'),
  opacity: styleRange('opacity'), zIndex: styleRange('zIndex'), rotate: styleRange('rotate'),
};

const STACK_DIRECTIONS: readonly unknown[] = ['front', 'back', 'forward', 'backward'];
const isStackTo = (v: unknown) => STACK_DIRECTIONS.includes(v) || (isObj(v) && keys(v, 'to', ['index']).length === 0 && isInt(v.index) && v.index >= 0);
const IDENT = /^[A-Za-z_$][\w$]*$/;
/** Keys core's cue writer refuses; rejected here too so app-core and the sidecar agree at the wire. */
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const isOptKey = (k: string) => IDENT.test(k) && !FORBIDDEN_KEYS.has(k);
const optNum = (v: unknown) => v === undefined || isNum(v);
const cueOptValue = (v: unknown) => v === null || isNum(v) || isStr(v) || isBool(v);
const isCueKey = (v: unknown) => isObj(v) && keys(v, 'key', ['method', 'sel', 'nth', 'text']).length === 0
  && isStr(v.method) && (v.sel === null || isStr(v.sel)) && isInt(v.nth) && v.nth >= 0 && isStr(v.text);
const isCueSet = (v: unknown) => isObj(v) && keys(v, 'set', [], ['t', 'dur', 'method', 'opts']).length === 0
  && optNum(v.t) && optNum(v.dur) && optStr(v.method)
  && (v.opts === undefined || (isObj(v.opts) && Object.entries(v.opts).every(([k, x]) => isOptKey(k) && cueOptValue(x))));

const isNewCue = (v: unknown) => isObj(v) && keys(v, 'cue', ['method', 'sel', 't'], ['dur', 'opts']).length === 0
  && isStr(v.method) && Object.hasOwn(CUE_OPTIONS, v.method) && (v.sel === null || isStr(v.sel)) && isNum(v.t) && optNum(v.dur)
  && (v.opts === undefined || (isObj(v.opts) && Object.entries(v.opts).every(([k, x]) => isOptKey(k) && (isNum(x) || isStr(x) || isBool(x)))));

const CUE_KEY_ARG: [boolean, (v: unknown) => boolean, string] = [true, isCueKey, '{method, sel: string or null, nth, text}'];

/** Nesting bound for untrusted JSON args, matching core's preset MAX_DEPTH, so the walk below cannot overflow the stack. */
const MAX_JSON_DEPTH = 32;
/** True when no number at any depth is non-finite (JSON.parse('1e999') gives Infinity, which emit would write as null) and nesting stays within MAX_JSON_DEPTH. */
const isFiniteJson = (v: unknown, depth = 0): boolean =>
  depth > MAX_JSON_DEPTH ? false
    : typeof v === 'number' ? Number.isFinite(v)
    : Array.isArray(v) ? v.every((x) => isFiniteJson(x, depth + 1))
    : isObj(v) ? Object.values(v).every((x) => isFiniteJson(x, depth + 1))
    : true;
// t may be left out: checkBuildStep requires it only for beat starts (with and after steps anchor to the previous step).
const isBuildStep = (v: unknown) => isObj(v) && isStr(v.sel) && (v.t === undefined || (isNum(v.t) && v.t >= 0))
  && isFiniteJson(v) && checkBuildStep(v).errors.length === 0;
const isPlace = (v: unknown) => isObj(v) && keys(v, 'point', ['left', 'top']).length === 0 && isNum(v.left) && isNum(v.top);
/** Keys a children map refuses, as app-core's zod record would drop them silently. */
const PROTO_KEYS: readonly string[] = ['__proto__', 'constructor', 'prototype'];
const isChildMap = (v: unknown) =>
  isObj(v) && !PROTO_KEYS.some((k) => Object.hasOwn(v, k)) && Object.values(v).every(isPlace);
const isGroupBox = (v: unknown) => isObj(v) && keys(v, 'box', ['left', 'top', 'width', 'height']).length === 0
  && isNum(v.left) && isNum(v.top) && isNum(v.width) && isNum(v.height) && v.width >= 0 && v.height >= 0;

const EDIT_ARGS: Record<LeafOpName, Record<string, [boolean, (v: unknown) => boolean, string]>> = {
  setText: { id: [true, isStr, 'a string'], html: [true, isStr, 'a string'], scene: [false, isStr, 'a string'] },
  setStyle: { id: [true, isStr, 'a string'], style: [true, propsOf(STYLE_PROPS), 'left/top/width/height/fontSize/fontWeight as number, string or null; color/textAlign/fontStyle/fontFamily/textDecoration as string or null; position as relative, absolute, static or null; background/borderColor as string or null; borderWidth/borderRadius as number, string or null; borderStyle as solid, dashed, dotted, none or null; opacity as 0 to 1, zIndex as an integer of 0 or more, either as a number, a decimal string, var(--token) or null; rotate as degrees from -360 to 360, a number, a deg string or null; no url(, expression(, javascript: or @import'], scene: [false, isStr, 'a string'] },
  setAttr: { id: [true, isStr, 'a string'], name: [true, isStr, 'a string'], value: [true, (v) => v === null || v === true || isStr(v), 'a string, true or null'], scene: [false, isStr, 'a string'] },
  setSvgAttrs: { id: [true, isStr, 'a string'], attrs: [true, (v) => isObj(v) && Object.keys(v).length > 0 && Object.values(v).every(styleValue), 'a non-empty {name: number, string or null}'], scene: [false, isStr, 'a string'] },
  deleteElement: { id: [true, isStr, 'a string'], scene: [false, isStr, 'a string'] },
  reorderElement: { id: [true, isStr, 'a string'], to: [true, isStackTo, 'front, back, forward, backward or {index}'], scene: [false, isStr, 'a string'] },
  setArrow: {
    id: [true, isStr, 'a string'], from: [true, isPoint, 'a point {x, y} of finite numbers'], to: [true, isPoint, 'a point {x, y} of finite numbers'],
    head: [false, isHead, 'end, both or none'],
    width: [false, isArrowWidth, `a number from ${MIN_ARROW_WIDTH} to ${MAX_ARROW_WIDTH}`], scene: [false, isStr, 'a string'],
  },
  insertSvgElement: {
    parent: [true, isStr, 'a string'], tag: [true, isStr, 'a string'], text: [false, isStr, 'a string'], scene: [false, isStr, 'a string'],
    attrs: [false, (v) => isObj(v) && Object.values(v).every((x) => x === null || isNum(x) || isStr(x)), 'an object of numbers, strings or null'],
    index: [false, (v) => isInt(v) && v >= 0, 'a non-negative integer'],
  },
  deleteSvgParts: { keys: [true, (v) => Array.isArray(v) && v.length > 0 && v.length <= MAX_DELETE_KEYS && v.every(isStr), `an array of 1 to ${MAX_DELETE_KEYS} strings`], scene: [false, isStr, 'a string'] },
  insertBeat: {
    chapter: [true, isStr, 'a string'], index: [true, (v) => isInt(v) && v >= 0, 'a non-negative integer'],
    beat: [true, (v) => isObj(v) && keys(v, 'beat', ['id', 'label'], ['notes', 'hold']).length === 0 && isStr(v.id) && isStr(v.label) && optStr(v.notes) && (v.hold === undefined || (isNum(v.hold) && v.hold >= 0)), '{id, label, notes?, hold?}'],
  },
  deleteBeat: { ref: [true, isStr, 'a string'] },
  duplicateBeat: { ref: [true, isStr, 'a string'], newId: [true, isStr, 'a string'], label: [false, isStr, 'a string'] },
  moveBeat: { ref: [true, isStr, 'a string'], chapter: [true, isStr, 'a string'], index: [true, (v) => isInt(v) && v >= 0, 'a non-negative integer'] },
  setHold: { ref: [true, isStr, 'a string'], hold: [true, nullable((v) => isNum(v) && v >= 0), 'a non-negative number or null'] },
  setNotes: { ref: [true, isStr, 'a string'], notes: [true, nullable(isStr), 'a string or null'] },
  setBuilds: { ref: [true, isStr, 'a string'], builds: [true, nullable((v) => Array.isArray(v) && v.every(isBuildStep)), 'an array of steps ({sel, t >= 0 (optional for with and after starts), effect or preset}, finite numbers) or null'] },
  // Core setPreset checks the document itself (sage-preset/1 shape, safe CSS, limits) and refuses with bad-preset.
  setPreset: { id: [true, isStr, 'a string'], preset: [true, nullable((v) => isObj(v) && isFiniteJson(v)), `a preset object (finite numbers, nested at most ${MAX_JSON_DEPTH} deep) or null`] },
  stretchBeat: { ref: [true, isStr, 'a string'], factor: [true, (v) => isNum(v) && v > 0, 'a positive number'] },
  setBeat: { ref: [true, isStr, 'a string'], props: [true, propsOf({ label: isStr, backup: nullable(isBool), dark: nullable(isBool) }), '{label?, backup?, dark?}'] },
  setChapter: { chapter: [true, isStr, 'a string'], props: [true, propsOf({ label: isStr, dark: nullable(isBool), private: nullable(isBool), backup: nullable(isBool) }), '{label?, dark?, private?, backup?}'] },
  pasteElement: {
    id: [true, isStr, 'a string'], root: [true, isStr, 'a string'],
    html: [true, (v) => isStr(v) && Buffer.byteLength(v, 'utf8') <= MAX_PASTE_HTML, 'a string of at most 256 KB'],
    dx: [true, isNum, 'a finite number'], dy: [true, isNum, 'a finite number'], made: [false, (v) => v === 'app' || v === 'claude', "'app' or 'claude'"],
  },
  setCue: { ref: [true, isStr, 'a string'], key: CUE_KEY_ARG, set: [true, isCueSet, '{t?, dur?, method?, opts?} with opts values number, string, boolean or null under identifier keys'] },
  deleteCue: { ref: [true, isStr, 'a string'], key: CUE_KEY_ARG },
  insertCue: { ref: [true, isStr, 'a string'], cue: [true, isNewCue, '{method, sel, t, dur?, opts?}: method a CUE_OPTIONS method, opts values number, string or boolean under identifier keys'] },
  insertElement: {
    kind: [true, isOneOf(INSERT_KINDS), INSERT_KINDS.join(', ')], root: [true, isStr, 'a string'], id: [true, isId, 'an id (no spaces or >)'],
    arrow: [false, isInsertArrow, `{from, to, head?, width?}: finite points, head end, both or none, width ${MIN_ARROW_WIDTH} to ${MAX_ARROW_WIDTH}`],
    box: [false, isBox, '{x, y, w, h} as finite numbers'],
    text: [false, isStr, 'a string'], src: [false, isStr, 'a string'], alt: [false, isStr, 'a string'], made: [false, isOneOf(MADE_BY), 'app or claude'],
  },
  groupElements: {
    ids: [true, (v) => Array.isArray(v) && v.length > 0 && v.every(isStr), 'a non-empty array of ids'], id: [true, isStr, 'a string'],
    box: [true, isGroupBox, '{left, top, width, height} as finite numbers, width and height non-negative'],
    children: [true, isChildMap, '{id: {left, top}}, no prototype keys'],
    made: [false, (v) => v === 'app' || v === 'claude', 'app or claude'], scene: [false, isStr, 'a string'],
  },
  ungroupElement: {
    id: [true, isStr, 'a string'], children: [true, isChildMap, '{id: {left, top}}, no prototype keys'],
    scene: [false, isStr, 'a string'],
  },
};

export function checkPatch(v: unknown, at: string): Problems {
  if (!isObj(v)) return [`${at}: expected an object`];
  const r = v.range;
  return [
    ...keys(v, at, ['file', 'range', 'newText']),
    ...want(isStr(v.file) && v.file.length > 0 && !v.file.startsWith('/'), `${at}.file: expected a relative path`),
    ...want(Array.isArray(r) && r.length === 2 && isInt(r[0]) && isInt(r[1]) && r[0] >= 0 && r[1] >= r[0], `${at}.range: expected [start, end] with 0 <= start <= end`),
    ...want(isStr(v.newText), `${at}.newText: expected a string`),
  ];
}

export function checkInverse(v: unknown, at: string): Problems {
  if (!isObj(v)) return [`${at}: expected an object`];
  const d = v.digests;
  return [
    ...keys(v, at, ['patches', 'digests']),
    ...checkList(v.patches, `${at}.patches`, checkPatch),
    ...want(isObj(d) && Object.values(d).every((x) => isStr(x) && /^[0-9a-f]{64}$/.test(x)), `${at}.digests: expected {file: sha256 hex}`),
  ];
}

export function checkEditResult(r: unknown): Problems {
  if (!isObj(r)) return ['result: expected an object'];
  const s = r.stretch;
  return [
    ...keys(r, 'result', ['inverse', 'changed', 'ok', 'diagnostics'], ['holds', 'stretch', 'assigned']),
    ...want(r.assigned === undefined || (isStr(r.assigned) && /^[^\s>]+$/.test(r.assigned)), 'result.assigned: expected an id'),
    ...checkInverse(r.inverse, 'result.inverse'),
    ...checkList(r.changed, 'result.changed', (x, at) => want(isStr(x) && !x.startsWith('/'), `${at}: expected a relative path`)),
    ...want(typeof r.ok === 'boolean', 'result.ok: expected a boolean'),
    ...checkList(r.diagnostics, 'result.diagnostics', checkDiagnostic),
    ...(r.holds === undefined ? [] : checkList(r.holds, 'result.holds', checkHold)),
    ...(s === undefined ? [] : !isObj(s) ? ['result.stretch: expected an object'] : [
      ...keys(s, 'result.stretch', ['stretched', 'skipped']),
      ...want(isInt(s.stretched) && s.stretched >= 0, 'result.stretch.stretched: expected a non-negative integer'),
      ...checkList(s.skipped, 'result.stretch.skipped', (x, at) => isObj(x)
        ? [...keys(x, at, ['file', 'line', 'col', 'call', 'reason']), ...want(isStr(x.file) && isInt(x.line) && isInt(x.col) && isStr(x.call) && isStr(x.reason), `${at}: bad field types`)]
        : [`${at}: expected an object`]),
    ]),
  ];
}

/** Checks `{op, args}` at `at`; a batch's steps (`inBatch`) are leaf ops only. */
function checkEditOp(p: unknown, at: string, inBatch = false): Problems {
  if (!isObj(p)) return [`${at}: expected an object`];
  const problems = keys(p, at, ['op', 'args']);
  if (p.op === 'batch') return [...problems, ...(inBatch ? [`${at}.op: a batch cannot contain a batch`] : checkBatchArgs(p.args, `${at}.args`))];
  if (!LEAF_OPS.includes(p.op as LeafOpName)) return [...problems, `${at}.op: expected one of ${(inBatch ? LEAF_OPS : EDIT_OPS).join(', ')}`];
  return [...problems, ...checkArgsShape(p.args, `${at}.args`, EDIT_ARGS[p.op as LeafOpName]), ...(p.op === 'insertElement' ? checkInsertGeometry(p.args, `${at}.args`) : [])];
}

/** insertElement: kind arrow takes `arrow` and no box, every other kind `box` and no arrow. */
function checkInsertGeometry(a: unknown, at: string): Problems {
  if (!isObj(a)) return [];
  return a.kind === 'arrow'
    ? want('arrow' in a && !('box' in a), `${at}: an arrow takes arrow {from, to} and no box`)
    : want('box' in a && !('arrow' in a), `${at}: a ${String(a.kind)} takes a box and no arrow`);
}

function checkBatchArgs(a: unknown, at: string): Problems {
  if (!isObj(a)) return [`${at}: expected an object`];
  const ops = a.ops;
  return [
    ...keys(a, at, ['title', 'ops']),
    ...('title' in a ? want(isStr(a.title) && a.title.trim().length > 0, `${at}.title: expected a non-empty string`) : []),
    ...(!('ops' in a) ? [] : Array.isArray(ops) && ops.length >= 1 && ops.length <= MAX_BATCH_OPS
      ? ops.flatMap((o, i) => checkEditOp(o, `${at}.ops[${i}]`, true))
      : [`${at}.ops: expected 1 to ${MAX_BATCH_OPS} ops`]),
  ];
}

export const editParamCheckers: { [M in keyof EditMethods]: (p: unknown) => Problems } = {
  'talk.edit': (p) => checkEditOp(p, 'params'),
  'talk.revert': (p) => checkInverse(p, 'params'),
};

export const editResultCheckers: { [M in keyof EditMethods]: (r: unknown) => Problems } = {
  'talk.edit': checkEditResult,
  'talk.revert': checkEditResult,
};

export const paramCheckers: { [M in MethodName]: (p: unknown) => Problems } = {
  'app.ping': (p) => checkEmpty(p),
  'app.shutdown': (p) => checkEmpty(p),
  'talk.close': (p) => checkEmpty(p),
  'talk.build': (p) => checkEmpty(p),
  'talk.layout': (p) => checkEmpty(p),
  'talk.open': (p) => {
    if (!isObj(p)) return ['params: expected an object'];
    return [
      ...keys(p, 'params', ['path'], ['watch']),
      ...want(typeof p.path === 'string' && p.path.length > 0, 'params.path: expected a non-empty string'),
      ...want(p.watch === undefined || typeof p.watch === 'boolean', 'params.watch: expected a boolean'),
    ];
  },
  'talk.watch': (p) => {
    if (!isObj(p)) return ['params: expected an object'];
    return [...keys(p, 'params', ['enabled']), ...want(typeof p.enabled === 'boolean', 'params.enabled: expected a boolean')];
  },
  ...editParamCheckers,
};

export const resultCheckers: { [M in MethodName]: (r: unknown) => Problems } = {
  'app.ping': (r) => {
    if (!isObj(r)) return ['result: expected an object'];
    return [
      ...keys(r, 'result', ['pong', 'protocol', 'version', 'pid']),
      ...want(r.pong === true, 'result.pong: expected true'),
      ...want(r.protocol === PROTOCOL_VERSION, `result.protocol: expected ${PROTOCOL_VERSION}`),
      ...want(typeof r.version === 'string', 'result.version: expected a string'),
      ...want(isInt(r.pid), 'result.pid: expected an integer'),
    ];
  },
  'app.shutdown': (r) => checkEmpty(r ?? null, 'result'),
  'talk.close': (r) => checkEmpty(r ?? null, 'result'),
  'talk.build': (r) => checkBuildResult(r),
  'talk.layout': (r) => {
    if (!isObj(r)) return ['result: expected an object'];
    return [
      ...keys(r, 'result', ['holds', 'duration', 'diagnostics']),
      ...checkList(r.holds, 'result.holds', checkHold),
      ...want(typeof r.duration === 'number', 'result.duration: expected a number'),
      ...checkList(r.diagnostics, 'result.diagnostics', checkDiagnostic),
    ];
  },
  'talk.open': (r) => {
    if (!isObj(r)) return ['result: expected an object'];
    return [
      ...keys(r, 'result', ['kind', 'root', 'filmURL'], ['holds', 'build']),
      ...want(r.kind === 'beatFormat' || r.kind === 'legacy', 'result.kind: bad value'),
      ...want(typeof r.root === 'string', 'result.root: expected a string'),
      ...want(typeof r.filmURL === 'string' && r.filmURL.startsWith('file://'), 'result.filmURL: expected a file:// URL'),
      ...(r.holds === undefined ? [] : checkList(r.holds, 'result.holds', checkHold)),
      ...(r.build === undefined ? [] : checkBuildResult(r.build, 'result.build')),
    ];
  },
  'talk.watch': (r) => {
    if (!isObj(r)) return ['result: expected an object'];
    return [...keys(r, 'result', ['watching']), ...want(typeof r.watching === 'boolean', 'result.watching: expected a boolean')];
  },
  ...editResultCheckers,
};

export const notificationCheckers: { [N in NotificationName]: (p: unknown) => Problems } = {
  'talk.changed': (p) => {
    if (!isObj(p)) return ['params: expected an object'];
    return [
      ...keys(p, 'params', ['paths', 'source']),
      ...checkList(p.paths, 'params.paths', (x, at) => want(typeof x === 'string' && !x.startsWith('/'), `${at}: expected a relative path`)),
      ...want(p.source === 'app' || p.source === 'external' || p.source === 'claude', 'params.source: bad value'),
    ];
  },
  'talk.built': (p) => {
    if (!isObj(p)) return ['params: expected an object'];
    return [
      ...keys(p, 'params', ['ok', 'diagnostics', 'ms', 'trigger'], ['holds']),
      ...checkBuildFields(p, 'params'),
      ...want(p.trigger === 'open' || p.trigger === 'request' || p.trigger === 'change' || p.trigger === 'edit', 'params.trigger: bad value'),
      ...(p.holds === undefined ? [] : checkList(p.holds, 'params.holds', checkHold)),
    ];
  },
};

export function checkErrorObject(v: unknown, at = 'error'): Problems {
  if (!isObj(v)) return [`${at}: expected an object`];
  return [
    ...keys(v, at, ['code', 'message'], ['data']),
    ...want(isInt(v.code), `${at}.code: expected an integer`),
    ...want(typeof v.message === 'string', `${at}.message: expected a string`),
  ];
}

export type Classified =
  | { type: 'request'; msg: RequestMessage }
  | { type: 'notification'; msg: NotificationMessage }
  | { type: 'response'; msg: SuccessResponse }
  | { type: 'error'; msg: ErrorResponse };

/** Classifies one decoded line by envelope shape, or returns the reason it is not a message. */
export function classify(v: unknown): Classified | { type: 'invalid'; reason: string } {
  if (!isObj(v)) return { type: 'invalid', reason: 'not a JSON object' };
  if (v.jsonrpc !== JSONRPC) return { type: 'invalid', reason: "jsonrpc must be '2.0'" };
  const hasId = 'id' in v;
  if (typeof v.method === 'string') {
    if (!hasId) return { type: 'notification', msg: v as unknown as NotificationMessage };
    if (!isInt(v.id)) return { type: 'invalid', reason: 'id must be an integer' };
    return { type: 'request', msg: v as unknown as RequestMessage };
  }
  if ('method' in v) return { type: 'invalid', reason: 'method must be a string' };
  if (!hasId) return { type: 'invalid', reason: 'missing id' };
  if ('error' in v) {
    if (!(v.id === null || isInt(v.id))) return { type: 'invalid', reason: 'id must be an integer or null' };
    return { type: 'error', msg: v as unknown as ErrorResponse };
  }
  if ('result' in v) {
    if (!isInt(v.id)) return { type: 'invalid', reason: 'id must be an integer' };
    return { type: 'response', msg: v as unknown as SuccessResponse };
  }
  return { type: 'invalid', reason: 'neither a request, notification nor response' };
}

// =======================================================================================
// Claude bridge (Phase 4, PLAN 6). Kept in its own section so other protocol additions merge
// cleanly. `claude.*` methods are app -> sidecar; `app.ask|state|goto` are sidecar -> app
// requests the Swift client answers through setRequestHandler. Fixtures: tests/rpc/claude/.
// =======================================================================================

export interface ClaudeSendParams {
  /** The user's message. */
  text: string;
  /** Absolute or talk-relative paths the user attached (from the Materials sidebar). */
  attachments?: string[];
  /**
   * Reasoning effort for this and later requests (the pane's footer control). The Agent SDK's
   * `effort` option; a running conversation switches with Query.applyFlagSettings. Absent: unchanged.
   */
  effort?: ClaudeEffort;
  /**
   * Model for this and later requests (the pane's model menu): a Claude model id such as
   * `claude-fable-5-1`. A running conversation switches with Query.setModel. Absent: unchanged.
   */
  model?: string;
  /**
   * What the message is about (the pane's context chip): the canvas selection and the hold it
   * sits in. The sidecar puts it in front of the text as a [Context] block. Absent: no context.
   */
  context?: ClaudeSendContext;
}
export interface ClaudeSendContext {
  /** Selected element ids, possibly none. */
  selection: string[];
  /** The hold's beat, 1-based number and label. */
  beat?: string;
  hold?: number;
  label?: string;
  /** What Ask Claude was opened on (element, beat, cue, turn, preset, ...). */
  topic?: string;
}
/** The models the pane offers, most capable first (any `claude-` id is accepted). */
export const CLAUDE_MODELS = ['claude-fable-5-1', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] as const;
export const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ClaudeEffort = (typeof CLAUDE_EFFORTS)[number];
export interface ClaudeSendResult {
  /** 1-based count of messages sent in this sidecar. */
  turn: number;
}
export interface ClaudeInterruptResult {
  /** False when nothing was running. */
  interrupted: boolean;
}

export interface ClaudeMethods {
  /** Queues a user message; replies at once. Output arrives as claude.* notifications. */
  'claude.send': { params: ClaudeSendParams; result: ClaudeSendResult };
  'claude.interrupt': { params: Empty | undefined; result: ClaudeInterruptResult };
  /** Ends the conversation and forgets .sage/session.json; the next send starts fresh. */
  'claude.reset': { params: Empty | undefined; result: Empty };
}
export type ClaudeMethodName = keyof ClaudeMethods;

export type ClaudeState = 'idle' | 'starting' | 'running' | 'error';

export interface ClaudeStatusParams {
  state: ClaudeState;
  sessionId?: string;
  model?: string;
  /** Human-readable detail: an error, a skipped materials folder, "resumed", "forked". */
  message?: string;
  /** True once the init message listed the bundled academic-talk-film skill. */
  skillLoaded?: boolean;
}

export interface ClaudeDeltaParams {
  /** Streamed assistant text (Markdown), appended to the current assistant message. */
  text: string;
}

export type ClaudeToolStatus = 'running' | 'done' | 'error' | 'denied';

export interface ClaudeToolParams {
  /** The tool_use id; later notifications for the same call reuse it. */
  id: string;
  /** Tool name with the app server's prefix removed (`talk_frame`, not `mcp__talk__talk_frame`). */
  name: string;
  /** One line: a talk-relative path, a command, a beat. */
  summary: string;
  status: ClaudeToolStatus;
  /** Expanded text for the row: the result or error, truncated. */
  detail?: string;
  /** Talk-relative path for file tools inside the talk. */
  path?: string;
  /** 'chapter.beat' the edit touched (Write/Edit in the talk) or the tool moved to. */
  beat?: string;
}

export interface ClaudeUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  /** Context size after this request: input + cache read + cache creation of its last model call. */
  contextTokens: number;
}

export type ClaudeErrorKind = 'budget' | 'max_turns' | 'execution' | 'interrupted' | 'process';

export interface ClaudeResultParams {
  /** USD spent by this request. */
  cost: number;
  /** USD spent in this conversation since the sidecar started. */
  totalCost: number;
  usage: ClaudeUsage;
  sessionId: string;
  durationMs: number;
  turns: number;
  error?: { kind: ClaudeErrorKind; message: string };
}

/** An element a turn changed: its id, the 'chapter.beat' it belongs to, and its data-made value. */
export interface ClaudeTurnElement { id: string; beat?: string; made?: string }

/** Why a file Claude wrote is left out of the turn's inverse. */
export type ClaudeTurnExcludedReason = 'mixed' | 'created' | 'tooLarge' | 'binary' | 'external' | 'deleted';
export const CLAUDE_TURN_EXCLUDED_REASONS: readonly ClaudeTurnExcludedReason[] = ['mixed', 'created', 'tooLarge', 'binary', 'external', 'deleted'];

/** Sent once after a turn that wrote talk files: what changed and how to undo it with talk.revert. */
export interface ClaudeTurnParams {
  /** The claude.send `turn` this reports. */
  turn: number;
  /** Talk-relative paths the inverse restores, sorted. */
  files: string[];
  /** 'chapter.beat' refs the turn changed. */
  beats: string[];
  elements: ClaudeTurnElement[];
  /** Files Claude touched that the inverse leaves alone. */
  excluded?: { file: string; reason: ClaudeTurnExcludedReason }[];
  inverse: Inverse;
}

export interface ClaudeNotifications {
  'claude.status': ClaudeStatusParams;
  'claude.delta': ClaudeDeltaParams;
  'claude.tool': ClaudeToolParams;
  'claude.result': ClaudeResultParams;
  'claude.turn': ClaudeTurnParams;
}
export type ClaudeNotificationName = keyof ClaudeNotifications;

/** sidecar -> app: the approval sheet behind canUseTool. */
export interface AskParams {
  tool: string;
  /** The SDK's prompt sentence, or one the bridge composes. */
  title: string;
  summary: string;
  /** Absolute path the tool would touch, when there is one. */
  path?: string;
  /** Why it is asking (outside the talk, a shell command, ...). */
  reason: string;
  /** What "Allow for this talk" would persist, e.g. "Bash: npx" or "Write in ../paper". */
  scope: string;
}
export type AskDecision = 'allow' | 'allowTalk' | 'deny';
export interface AskResult { decision: AskDecision }

/** A canvas box in CSS px, top-left origin. */
export interface SelectedBox { x: number; y: number; w: number; h: number }
/** A beat build step that targets the object (index into the beat's builds). */
export interface SelectedBuildRef { beat: string; index: number }
/** The most chars SelectedObject.text may carry (the producer caps it). */
export const SELECTED_TEXT_MAX = 200;
/** One selected object as talk_state reports it. */
export interface SelectedObject {
  id: string;
  /** Lower-case tag name, e.g. "img". */
  tag: string;
  /** Scene file stem (scenes/<scene>.html). */
  scene: string;
  /** Id of the .scene root the object sits under. */
  root: string;
  box: SelectedBox;
  /** Plain text, tags stripped, at most SELECTED_TEXT_MAX chars. */
  text?: string;
  /** The raw data-made value (usually 'app' or 'claude', but talk files are hand-editable). Omitted, never null, when absent. */
  made?: string;
  builds?: SelectedBuildRef[];
}

export interface AppStateResult {
  /** Canvas time in seconds. */
  t: number;
  playing: boolean;
  /** The hold at or before t (1-based), its beat and label. */
  hold?: number;
  beat?: string;
  label?: string;
  /** Selected object ids on the canvas (Phase 3). */
  selection: string[];
  /** The selected objects in detail, in selection order (producers send one per id; not checked here). */
  selected?: SelectedObject[];
  /** The 1-based hold the inspector shows, whenever it shows one (it may differ from hold). */
  selectedHold?: number;
  /** True when the user pinned the canvas (it does not follow Claude). */
  pinned: boolean;
}
export interface AppGotoParams { t: number; beat?: string }
export interface AppGotoResult { t: number }

export interface AppRequests {
  'app.ask': { params: AskParams; result: AskResult };
  'app.state': { params: Empty | undefined; result: AppStateResult };
  'app.goto': { params: AppGotoParams; result: AppGotoResult };
}
export type AppRequestName = keyof AppRequests;

export const CLAUDE_METHOD_NAMES: readonly ClaudeMethodName[] = ['claude.send', 'claude.interrupt', 'claude.reset'];
export const CLAUDE_NOTIFICATION_NAMES: readonly ClaudeNotificationName[] = ['claude.status', 'claude.delta', 'claude.tool', 'claude.result', 'claude.turn'];
export const APP_REQUEST_NAMES: readonly AppRequestName[] = ['app.ask', 'app.state', 'app.goto'];

const optStrAt = (v: Record<string, unknown>, k: string, at: string) => want(v[k] === undefined || typeof v[k] === 'string', `${at}.${k}: expected a string`);
const strs = (v: Record<string, unknown>, fields: string[], at: string) => fields.flatMap((f) => want(typeof v[f] === 'string', `${at}.${f}: expected a string`));
const oneOf = (v: unknown, values: readonly string[], at: string) => want(typeof v === 'string' && values.includes(v), `${at}: bad value`);

/** Runs `body` on an object after checking its keys, or reports that it is not an object. */
function shape(v: unknown, at: string, required: string[], optional: string[], body: (o: Record<string, unknown>) => Problems): Problems {
  if (!isObj(v)) return [`${at}: expected an object`];
  return [...keys(v, at, required, optional), ...body(v)];
}

/** Most element ids one claude.send context may carry. */
export const MAX_CONTEXT_SELECTION = 64;
const ELEMENT_ID_RE = /^[^\s>]+$/;

/** Checks shape and ids only; contextPreamble (F2.2) escapes and caps the free text fields. */
const checkSendContext = (c: unknown, at: string) => shape(c, at, ['selection'], ['beat', 'hold', 'label', 'topic'], (v) => [
  ...checkList(v.selection, `${at}.selection`, (x, i) => want(typeof x === 'string' && ELEMENT_ID_RE.test(x), `${i}: expected an element id`)),
  ...want(!Array.isArray(v.selection) || v.selection.length <= MAX_CONTEXT_SELECTION, `${at}.selection: at most ${MAX_CONTEXT_SELECTION} ids`),
  ...optStrAt(v, 'beat', at), ...optStrAt(v, 'label', at),
  ...want(v.hold === undefined || (isInt(v.hold) && v.hold >= 1), `${at}.hold: expected a positive integer`),
  ...want(v.topic === undefined || (typeof v.topic === 'string' && v.topic.length > 0), `${at}.topic: expected a non-empty string`),
]);

export const claudeParamCheckers: { [M in ClaudeMethodName]: (p: unknown) => Problems } = {
  'claude.send': (p) => shape(p, 'params', ['text'], ['attachments', 'effort', 'model', 'context'], (v) => [
    ...want(typeof v.text === 'string' && v.text.trim().length > 0, 'params.text: expected a non-empty string'),
    ...(v.model === undefined ? [] : want(typeof v.model === 'string' && /^claude-[a-z0-9.-]+(\[1m\])?$/.test(v.model), 'params.model: expected a Claude model id (claude-...)')),
    ...(v.effort === undefined ? [] : oneOf(v.effort, CLAUDE_EFFORTS, 'params.effort')),
    ...(v.attachments === undefined ? [] : checkList(v.attachments, 'params.attachments', (x, at) => want(typeof x === 'string' && x.length > 0, `${at}: expected a path`))),
    ...(v.context === undefined ? [] : checkSendContext(v.context, 'params.context')),
  ]),
  'claude.interrupt': (p) => checkEmpty(p),
  'claude.reset': (p) => checkEmpty(p),
};

export const claudeResultCheckers: { [M in ClaudeMethodName]: (r: unknown) => Problems } = {
  'claude.send': (r) => shape(r, 'result', ['turn'], [], (v) => want(isInt(v.turn) && v.turn >= 1, 'result.turn: expected a positive integer')),
  'claude.interrupt': (r) => shape(r, 'result', ['interrupted'], [], (v) => want(typeof v.interrupted === 'boolean', 'result.interrupted: expected a boolean')),
  'claude.reset': (r) => checkEmpty(r ?? null, 'result'),
};

/** A talk-relative path: relPath (no leading '/', no '..' segment) and no backslash or drive prefix, so it cannot leave the talk. */
const isTalkRelPath = (x: unknown) => relPath(x) && !(x as string).includes('\\') && !/^[A-Za-z]:/.test(x as string);
const relPathAt = (x: unknown, at: string) => want(isTalkRelPath(x), `${at}: expected a relative path`);
const checkTurnElement = (x: unknown, at: string) => shape(x, at, ['id'], ['beat', 'made'], (e) => [
  ...want(typeof e.id === 'string' && e.id.length > 0, `${at}.id: expected a non-empty string`),
  ...optStrAt(e, 'beat', at), ...optStrAt(e, 'made', at),
]);
const checkExcluded = (x: unknown, at: string) => shape(x, at, ['file', 'reason'], [], (e) => [
  ...relPathAt(e.file, `${at}.file`), ...oneOf(e.reason, CLAUDE_TURN_EXCLUDED_REASONS, `${at}.reason`),
]);

const USAGE_FIELDS = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheCreationTokens', 'contextTokens'];
const checkUsage = (u: unknown, at: string) =>
  shape(u, at, USAGE_FIELDS, [], (v) => USAGE_FIELDS.flatMap((f) => want(isInt(v[f]) && (v[f] as number) >= 0, `${at}.${f}: expected a non-negative integer`)));

export const claudeNotificationCheckers: { [N in ClaudeNotificationName]: (p: unknown) => Problems } = {
  'claude.status': (p) => shape(p, 'params', ['state'], ['sessionId', 'model', 'message', 'skillLoaded'], (v) => [
    ...oneOf(v.state, ['idle', 'starting', 'running', 'error'], 'params.state'),
    ...optStrAt(v, 'sessionId', 'params'), ...optStrAt(v, 'model', 'params'), ...optStrAt(v, 'message', 'params'),
    ...want(v.skillLoaded === undefined || typeof v.skillLoaded === 'boolean', 'params.skillLoaded: expected a boolean'),
  ]),
  'claude.delta': (p) => shape(p, 'params', ['text'], [], (v) => strs(v, ['text'], 'params')),
  'claude.tool': (p) => shape(p, 'params', ['id', 'name', 'summary', 'status'], ['detail', 'path', 'beat'], (v) => [
    ...want(typeof v.id === 'string' && v.id.length > 0, 'params.id: expected a non-empty string'),
    ...strs(v, ['name', 'summary'], 'params'),
    ...oneOf(v.status, ['running', 'done', 'error', 'denied'], 'params.status'),
    ...optStrAt(v, 'detail', 'params'), ...optStrAt(v, 'beat', 'params'),
    ...want(v.path === undefined || (typeof v.path === 'string' && !v.path.startsWith('/')), 'params.path: expected a relative path'),
  ]),
  'claude.result': (p) => shape(p, 'params', ['cost', 'totalCost', 'usage', 'sessionId', 'durationMs', 'turns'], ['error'], (v) => [
    ...want(isNum(v.cost) && v.cost >= 0, 'params.cost: expected a non-negative number'),
    ...want(isNum(v.totalCost) && v.totalCost >= 0, 'params.totalCost: expected a non-negative number'),
    ...checkUsage(v.usage, 'params.usage'),
    ...strs(v, ['sessionId'], 'params'),
    ...want(isNum(v.durationMs) && v.durationMs >= 0, 'params.durationMs: expected a non-negative number'),
    ...want(isInt(v.turns) && v.turns >= 0, 'params.turns: expected a non-negative integer'),
    ...(v.error === undefined ? [] : shape(v.error, 'params.error', ['kind', 'message'], [], (e) => [
      ...oneOf(e.kind, ['budget', 'max_turns', 'execution', 'interrupted', 'process'], 'params.error.kind'),
      ...strs(e, ['message'], 'params.error'),
    ])),
  ]),
  'claude.turn': (p) => shape(p, 'params', ['turn', 'files', 'beats', 'elements', 'inverse'], ['excluded'], (v) => [
    ...want(isInt(v.turn) && v.turn >= 1, 'params.turn: expected a positive integer'),
    ...checkList(v.files, 'params.files', relPathAt),
    ...checkList(v.beats, 'params.beats', (x, at) => want(typeof x === 'string', `${at}: expected a string`)),
    ...checkList(v.elements, 'params.elements', checkTurnElement),
    ...(v.excluded === undefined ? [] : checkList(v.excluded, 'params.excluded', checkExcluded)),
    ...checkInverse(v.inverse, 'params.inverse'),
  ]),
};

export const appRequestParamCheckers: { [M in AppRequestName]: (p: unknown) => Problems } = {
  'app.ask': (p) => shape(p, 'params', ['tool', 'title', 'summary', 'reason', 'scope'], ['path'], (v) => [
    ...strs(v, ['tool', 'title', 'summary', 'reason', 'scope'], 'params'), ...optStrAt(v, 'path', 'params'),
  ]),
  'app.state': (p) => checkEmpty(p),
  'app.goto': (p) => shape(p, 'params', ['t'], ['beat'], (v) => [
    ...want(isNum(v.t) && v.t >= 0, 'params.t: expected a non-negative number'), ...optStrAt(v, 'beat', 'params'),
  ]),
};

const nonNeg = (v: unknown) => isNum(v) && v >= 0;
const checkSelectedBox = (b: unknown, at: string) => shape(b, at, ['x', 'y', 'w', 'h'], [], (v) => [
  ...want(isNum(v.x), `${at}.x: expected a number`), ...want(isNum(v.y), `${at}.y: expected a number`),
  ...want(nonNeg(v.w), `${at}.w: expected a non-negative number`), ...want(nonNeg(v.h), `${at}.h: expected a non-negative number`),
]);
const checkBuildRef = (r: unknown, at: string) => shape(r, at, ['beat', 'index'], [], (v) => [
  ...strs(v, ['beat'], at), ...want(isInt(v.index) && v.index >= 0, `${at}.index: expected a non-negative integer`),
]);
const checkSelectedObject = (o: unknown, at: string) => shape(o, at, ['id', 'tag', 'scene', 'root', 'box'], ['text', 'made', 'builds'], (v) => [
  ...strs(v, ['id', 'tag', 'scene', 'root'], at), ...checkSelectedBox(v.box, `${at}.box`), ...optStrAt(v, 'text', at),
  ...want(typeof v.text !== 'string' || v.text.length <= SELECTED_TEXT_MAX, `${at}.text: expected at most ${SELECTED_TEXT_MAX} chars`),
  ...optStrAt(v, 'made', at),
  ...(v.builds === undefined ? [] : checkList(v.builds, `${at}.builds`, checkBuildRef)),
]);

export const appRequestResultCheckers: { [M in AppRequestName]: (r: unknown) => Problems } = {
  'app.ask': (r) => shape(r, 'result', ['decision'], [], (v) => oneOf(v.decision, ['allow', 'allowTalk', 'deny'], 'result.decision')),
  'app.state': (r) => shape(r, 'result', ['t', 'playing', 'selection', 'pinned'], ['hold', 'beat', 'label', 'selected', 'selectedHold'], (v) => [
    ...want(isNum(v.t) && v.t >= 0, 'result.t: expected a non-negative number'),
    ...want(typeof v.playing === 'boolean', 'result.playing: expected a boolean'),
    ...want(typeof v.pinned === 'boolean', 'result.pinned: expected a boolean'),
    ...checkList(v.selection, 'result.selection', (x, at) => want(typeof x === 'string', `${at}: expected a string`)),
    ...want(v.hold === undefined || (isInt(v.hold) && v.hold >= 1), 'result.hold: expected a positive integer'),
    ...optStrAt(v, 'beat', 'result'), ...optStrAt(v, 'label', 'result'),
    ...(v.selected === undefined ? [] : checkList(v.selected, 'result.selected', checkSelectedObject)),
    ...want(v.selectedHold === undefined || (isInt(v.selectedHold) && v.selectedHold >= 1), 'result.selectedHold: expected a positive integer'),
  ]),
  'app.goto': (r) => shape(r, 'result', ['t'], [], (v) => want(isNum(v.t) && v.t >= 0, 'result.t: expected a non-negative number')),
};

// =======================================================================================
// Publish and export (Phase 5, PLAN 5.6). Its own section, like Claude's, so other protocol
// additions merge cleanly. Fixtures: tests/rpc/publish/, checked by publish-protocol.test.ts
// and PublishProtocolTests.swift. Implementation: src/publish/.
// =======================================================================================

export interface PublishParams {
  /** Output file name without .html (letters, digits, . _ -). Default: the talk folder's name, slugified. */
  slug?: string;
}
export interface PublishResult {
  /** Absolute path of the public file (<talk>/build/public/<slug>.html). */
  path: string;
  bytes: number;
  /** Holds in the public film (private chapters out, end card in). */
  holds: number;
  /** Public film duration in seconds. */
  duration: number;
  /** Non-fatal problems; `publish-private-text` / `publish-private-leak` flag private labels or notes that would ship. */
  warnings: Diagnostic[];
}

export type ExportKind = 'png' | 'pdf';
export interface ExportParams {
  kind: ExportKind;
  /** 'all' (default) or 1-based hold numbers of the full film (backups included). */
  holds?: 'all' | number[];
  /** Also render each hold `around` seconds before and after (frames sorted by time). */
  around?: number;
}
export interface ExportResult {
  kind: ExportKind;
  /** Absolute folder written: <talk>/build/export/png for PNGs, <talk>/build/export for the PDF. */
  dir: string;
  /** Absolute paths written: one PNG per frame, or the one PDF. */
  files: string[];
  /** Frames rendered (= PNG files = PDF pages). */
  frames: number;
  /** Frame size: 1920x1080 px, which is also the PDF page size in points. */
  width: number;
  height: number;
  ms: number;
  /** Uncaught page errors while rendering. */
  errors: string[];
}
export interface ExportProgressParams { kind: ExportKind; done: number; total: number }

export type SiteName = 'personal' | 'lab';
export interface SiteStageParams {
  site: SiteName;
  /** Absolute path of the site repository's working tree (from the app's settings). */
  repo: string;
  /** The published file's slug: <talk>/build/public/<slug>.html goes to public/talks/<slug>.html. */
  slug: string;
  /** The publication to link the slides from: its `id` in publications.yaml, or its exact title. */
  paperEntry?: string;
}
export type SiteFileStatus = 'added' | 'modified' | 'unchanged';
export interface SiteFile { path: string; status: SiteFileStatus }
export interface SiteStageResult {
  site: SiteName;
  /** The repository's top level, symlinks resolved. */
  repo: string;
  /** The page's path on the site (/talks/<slug>.html). */
  url: string;
  /** Every file stage looked at, repo-relative. Commit the ones not 'unchanged'. */
  files: SiteFile[];
  /** The YAML files' diff plus a stat line for the HTML file. Empty when nothing changed. */
  diff: string;
  /** What was skipped and why (an auto-generated YAML file, a paper that was not found). */
  notes: string[];
}
export interface SiteCommitParams {
  repo: string;
  /** Repo-relative paths to commit (only these; other staged changes stay staged). */
  paths: string[];
  message: string;
}
export interface SiteCommitResult {
  /** The new commit's full hash. */
  commit: string;
  /** One line per committed file plus the subject. */
  summary: string;
}

/** QR codes for the title and end card (publishing.md): each URL given becomes assets/qr-<name>.svg. */
export interface QrParams { paper?: string; slides?: string; package?: string }
export interface QrResult {
  /** Talk-relative paths written (assets/qr-paper.svg, ...), in the order paper, slides, package. */
  files: string[];
}

export interface PublishMethods {
  /** Writes the public single file (talkc publish). PublishFailed (data.diagnostics) when it cannot. */
  'talk.publish': { params: PublishParams | undefined; result: PublishResult };
  /** Rebuilds, then renders holds to PNGs or a PDF; talk.exportProgress after each frame. */
  'talk.export': { params: ExportParams; result: ExportResult };
  /** Copies the published file into a site repo and edits its YAML; never commits. */
  'site.stage': { params: SiteStageParams; result: SiteStageResult };
  /** Commits the given paths in a site repo (the user clicked Commit). Never pushes. */
  'site.commit': { params: SiteCommitParams; result: SiteCommitResult };
  /** Writes SVG QR codes into the talk's assets/ (as app writes). */
  'talk.qr': { params: QrParams; result: QrResult };
}
export type PublishMethodName = keyof PublishMethods;
export interface PublishNotifications { 'talk.exportProgress': ExportProgressParams }
export type PublishNotificationName = keyof PublishNotifications;

export const PUBLISH_METHOD_NAMES: readonly PublishMethodName[] = ['talk.publish', 'talk.export', 'site.stage', 'site.commit', 'talk.qr'];
export const QR_NAMES = ['paper', 'slides', 'package'] as const;
const isUrl = (v: unknown) => typeof v === 'string' && /^https?:\/\/[^\s]+$/.test(v) && v.length <= 2000;
export const PUBLISH_NOTIFICATION_NAMES: readonly PublishNotificationName[] = ['talk.exportProgress'];

export const PublishErrorCode = {
  /** talk.publish / talk.export: the build or the public cut failed. data.diagnostics. */
  PublishFailed: -32020,
  /** site.stage: build/public/<slug>.html does not exist yet. */
  NotPublished: -32021,
  /** site.*: not a repository's top level, a version-control command failed, a YAML file does not parse. */
  SiteFailed: -32022,
} as const;

export const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const isSlug = (v: unknown) => typeof v === 'string' && SLUG_RE.test(v) && !v.includes('..') && v.length <= 120;
const absPath = (v: unknown) => typeof v === 'string' && v.startsWith('/');
const relPath = (v: unknown) => typeof v === 'string' && v.length > 0 && !v.startsWith('/') && !v.split('/').includes('..');
const KINDS = ['png', 'pdf'] as const, SITES = ['personal', 'lab'] as const, FILE_STATUS = ['added', 'modified', 'unchanged'] as const;
const strList = (v: unknown, at: string) => checkList(v, at, (x, a) => want(typeof x === 'string', `${a}: expected a string`));

export const publishParamCheckers: { [M in PublishMethodName]: (p: unknown) => Problems } = {
  'talk.publish': (p) => (p === undefined ? [] : shape(p, 'params', [], ['slug'], (v) => want(v.slug === undefined || isSlug(v.slug), 'params.slug: expected letters, digits, . _ -'))),
  'talk.export': (p) => shape(p, 'params', ['kind'], ['holds', 'around'], (v) => [
    ...oneOf(v.kind, KINDS, 'params.kind'),
    ...want(v.holds === undefined || v.holds === 'all' || (Array.isArray(v.holds) && v.holds.length > 0 && v.holds.every((h) => isInt(h) && h >= 1)), "params.holds: expected 'all' or a non-empty list of hold numbers"),
    ...want(v.around === undefined || (isNum(v.around) && v.around > 0 && v.around <= 10), 'params.around: expected seconds in (0, 10]'),
  ]),
  'site.stage': (p) => shape(p, 'params', ['site', 'repo', 'slug'], ['paperEntry'], (v) => [
    ...oneOf(v.site, SITES, 'params.site'),
    ...want(absPath(v.repo), 'params.repo: expected an absolute path'),
    ...want(isSlug(v.slug), 'params.slug: expected letters, digits, . _ -'),
    ...want(v.paperEntry === undefined || (typeof v.paperEntry === 'string' && v.paperEntry.trim().length > 0), 'params.paperEntry: expected a non-empty string'),
  ]),
  'talk.qr': (p) => shape(p, 'params', [], [...QR_NAMES], (v) => [
    ...want(QR_NAMES.some((k) => v[k] !== undefined), 'params: expected at least one of paper, slides, package'),
    ...QR_NAMES.flatMap((k) => want(v[k] === undefined || isUrl(v[k]), `params.${k}: expected an http(s) URL`)),
  ]),
  'site.commit': (p) => shape(p, 'params', ['repo', 'paths', 'message'], [], (v) => [
    ...want(absPath(v.repo), 'params.repo: expected an absolute path'),
    ...want(Array.isArray(v.paths) && v.paths.length > 0 && v.paths.every(relPath), 'params.paths: expected repo-relative paths'),
    ...want(typeof v.message === 'string' && v.message.trim().length > 0, 'params.message: expected a non-empty string'),
  ]),
};

export const publishResultCheckers: { [M in PublishMethodName]: (r: unknown) => Problems } = {
  'talk.publish': (r) => shape(r, 'result', ['path', 'bytes', 'holds', 'duration', 'warnings'], [], (v) => [
    ...want(absPath(v.path) && String(v.path).endsWith('.html'), 'result.path: expected an absolute .html path'),
    ...want(isInt(v.bytes) && v.bytes > 0, 'result.bytes: expected a positive integer'),
    ...want(isInt(v.holds) && v.holds >= 0, 'result.holds: expected a non-negative integer'),
    ...want(isNum(v.duration) && v.duration >= 0, 'result.duration: expected a non-negative number'),
    ...checkList(v.warnings, 'result.warnings', checkDiagnostic),
  ]),
  'talk.export': (r) => shape(r, 'result', ['kind', 'dir', 'files', 'frames', 'width', 'height', 'ms', 'errors'], [], (v) => [
    ...oneOf(v.kind, KINDS, 'result.kind'),
    ...want(absPath(v.dir), 'result.dir: expected an absolute path'),
    ...checkList(v.files, 'result.files', (x, at) => want(absPath(x), `${at}: expected an absolute path`)),
    ...want(isInt(v.frames) && v.frames >= 1, 'result.frames: expected a positive integer'),
    ...want(isInt(v.width) && isInt(v.height), 'result.width/height: expected integers'),
    ...want(isNum(v.ms) && v.ms >= 0, 'result.ms: expected a non-negative number'),
    ...strList(v.errors, 'result.errors'),
  ]),
  'site.stage': (r) => shape(r, 'result', ['site', 'repo', 'url', 'files', 'diff', 'notes'], [], (v) => [
    ...oneOf(v.site, SITES, 'result.site'),
    ...want(absPath(v.repo), 'result.repo: expected an absolute path'),
    ...want(typeof v.url === 'string' && v.url.startsWith('/'), 'result.url: expected a site path'),
    ...checkList(v.files, 'result.files', (x, at) => shape(x, at, ['path', 'status'], [], (f) => [
      ...want(relPath(f.path), `${at}.path: expected a repo-relative path`), ...oneOf(f.status, FILE_STATUS, `${at}.status`),
    ])),
    ...strs(v, ['diff'], 'result'),
    ...strList(v.notes, 'result.notes'),
  ]),
  'talk.qr': (r) => shape(r, 'result', ['files'], [], (v) => [
    ...checkList(v.files, 'result.files', (x, at) => want(typeof x === 'string' && /^assets\/qr-(paper|slides|package)\.svg$/.test(x), `${at}: expected assets/qr-<name>.svg`)),
  ]),
  'site.commit': (r) => shape(r, 'result', ['commit', 'summary'], [], (v) => [
    ...want(typeof v.commit === 'string' && /^[0-9a-f]{40,64}$/.test(v.commit), 'result.commit: expected a commit hash'),
    ...strs(v, ['summary'], 'result'),
  ]),
};

export const publishNotificationCheckers: { [N in PublishNotificationName]: (p: unknown) => Problems } = {
  'talk.exportProgress': (p) => shape(p, 'params', ['kind', 'done', 'total'], [], (v) => [
    ...oneOf(v.kind, KINDS, 'params.kind'),
    ...want(isInt(v.done) && isInt(v.total) && v.done >= 0 && v.total >= 1 && v.done <= v.total, 'params.done/total: expected 0 <= done <= total, total >= 1'),
  ]),
};

// =======================================================================================
// Motion (Direct Building E2): talk.cues, the JS and build motion rows of the talk (core's
// talkCues). Fixtures: tests/rpc/motion/, checked by motion-protocol.test.ts; no Swift client.
// =======================================================================================

export interface CuesParams {
  /** Keep one beat's rows. */
  ref?: string;
  /** Keep the rows that animate this element key (Recording.elements). */
  target?: string;
}
export interface CueLoc { file: string; line: number; col: number }
/** One motion row (core's TalkCue): a JS call site joined to its recorded calls, or one build step. */
export interface Cue {
  beat: string;
  origin: 'js' | 'build';
  /** Build rows: the step's index in the beat's builds. */
  build?: number | undefined;
  method: string;
  sel: string | null;
  /** JS rows: the site's key, talk-relative motion file and character range there. */
  key?: { method: string; sel: string | null; nth: number; text: string } | undefined;
  file?: string | undefined;
  range?: [number, number] | undefined;
  count: number;
  calls: number;
  /** Beat-relative extent of the joined calls; null when none ran. */
  start: number | null;
  end: number | null;
  targets: string[];
  loc?: CueLoc | undefined;
  beatLoc?: CueLoc | undefined;
  lock: CueLock | null;
  editable: string[];
  opts: Record<string, CueOptValue>;
  t: number | null;
  dur: number | null;
  /** Some joined call animates opacity. */
  opacity: boolean;
}
export interface CuesResult {
  cues: Cue[];
  /** sha256 (hex) of the talk's motion files by talk-relative path; covers every file a row's range points into. */
  digests: Record<string, string>;
}
export interface MotionMethods {
  /** Reads the talk's motion rows; never writes. */
  'talk.cues': { params: CuesParams | undefined; result: CuesResult };
}
export type MotionMethodName = keyof MotionMethods;
export const MOTION_METHOD_NAMES: readonly MotionMethodName[] = ['talk.cues'];
export const CUE_LOCKS = ['loop', 'conditional', 'helper', 'absolute', 'computed', 'unparsed'] as const satisfies readonly CueLock[];
/** Fails to compile when core adds a lock kind CUE_LOCKS does not list. */
const locksCovered: Exclude<CueLock, (typeof CUE_LOCKS)[number]> extends never ? true : never = true;
void locksCovered;

const numOrNull = nullable(isNum);
const checkLoc = (v: unknown, at: string) => (v === undefined ? [] : shape(v, at, ['file', 'line', 'col'], [], (l) => [
  ...want(relPath(l.file), `${at}.file: expected a talk-relative path`),
  ...want(isInt(l.line) && isInt(l.col) && l.line >= 1 && l.col >= 1, `${at}.line/col: expected positive integers`),
]));
const checkCueKey = (v: unknown, at: string) => shape(v, at, ['method', 'sel', 'nth', 'text'], [], (k) => [
  ...strs(k, ['method', 'text'], at),
  ...want(k.sel === null || isStr(k.sel), `${at}.sel: expected a string or null`),
  ...want(isInt(k.nth) && k.nth >= 0, `${at}.nth: expected a non-negative integer`),
]);
const isRange = (v: unknown) => Array.isArray(v) && v.length === 2 && v.every((n) => isInt(n) && n >= 0) && v[0] <= v[1];

function checkCueRow(c: Record<string, unknown>, at: string): Problems {
  const js = c.origin === 'js';
  return [
    ...oneOf(c.origin, ['js', 'build'], `${at}.origin`),
    ...want(!js || (c.key !== undefined && c.file !== undefined && c.range !== undefined), `${at}: JS rows need key, file and range`),
    ...want(js || (isInt(c.build) && c.build >= 0), `${at}.build: expected a step index`),
    ...want(!js || c.build === undefined, `${at}.build: only build rows carry a step index`),
    ...want(js || (c.key === undefined && c.file === undefined && c.range === undefined), `${at}: build rows carry no key, file or range`),
    ...(c.key === undefined ? [] : checkCueKey(c.key, `${at}.key`)),
    ...want(c.file === undefined || relPath(c.file), `${at}.file: expected a talk-relative path`),
    ...want(c.range === undefined || isRange(c.range), `${at}.range: expected [start, end] offsets`),
    ...checkLoc(c.loc, `${at}.loc`), ...checkLoc(c.beatLoc, `${at}.beatLoc`),
  ];
}

function checkCue(v: unknown, at: string): Problems {
  return shape(v, at, ['beat', 'origin', 'method', 'sel', 'count', 'calls', 'start', 'end', 'targets', 'lock', 'editable', 'opts', 't', 'dur', 'opacity'],
    ['build', 'key', 'file', 'range', 'loc', 'beatLoc'], (c) => [
      ...strs(c, ['beat', 'method'], at),
      ...want(c.sel === null || isStr(c.sel), `${at}.sel: expected a string or null`),
      ...want(isInt(c.count) && c.count >= 0 && isInt(c.calls) && c.calls >= 0, `${at}.count/calls: expected non-negative integers`),
      ...['start', 'end', 't', 'dur'].flatMap((k) => want(numOrNull(c[k]), `${at}.${k}: expected a number or null`)),
      ...strList(c.targets, `${at}.targets`), ...strList(c.editable, `${at}.editable`),
      ...(c.lock === null ? [] : oneOf(c.lock, CUE_LOCKS, `${at}.lock`)),
      ...want(isObj(c.opts) && Object.values(c.opts).every((o) => o === null || isNum(o) || isStr(o) || isBool(o)), `${at}.opts: expected literal values`),
      ...want(isBool(c.opacity), `${at}.opacity: expected a boolean`),
      ...checkCueRow(c, at),
    ]);
}

export const motionParamCheckers: { [M in MotionMethodName]: (p: unknown) => Problems } = {
  'talk.cues': (p) => (p === undefined ? [] : shape(p, 'params', [], ['ref', 'target'], (v) => [
    ...optStrAt(v, 'ref', 'params'), ...optStrAt(v, 'target', 'params'),
  ])),
};

/** Every file a row's range points into needs a digest, so a later edit can tell the row is stale. */
const missingDigests = (cues: unknown[], digests: Record<string, unknown>): Problems => cues.flatMap((c, i) =>
  (isObj(c) && isStr(c.file) && !Object.hasOwn(digests, c.file) ? [`result.cues[${i}].file: no digest for '${c.file}'`] : []));

export const motionResultCheckers: { [M in MotionMethodName]: (r: unknown) => Problems } = {
  'talk.cues': (r) => shape(r, 'result', ['cues', 'digests'], [], (v) => [
    ...checkList(v.cues, 'result.cues', checkCue),
    ...(isObj(v.digests)
      ? Object.entries(v.digests).flatMap(([f, d]) => want(relPath(f) && isStr(d) && /^[0-9a-f]{64}$/.test(d), `result.digests['${f}']: expected a sha256 hex digest`))
      : ['result.digests: expected an object']),
    ...(isObj(v.digests) && Array.isArray(v.cues) ? missingDigests(v.cues, v.digests) : []),
  ]),
};

// =======================================================================================
// Setup (Phase 6, docs/packaging.md): the onboarding sheet's checks and the render browser
// download. `setup.*` methods skip the request queue and need no open talk. Fixtures:
// tests/rpc/setup/, checked by setup.test.ts and SetupProtocolTests.swift.
// =======================================================================================

export type RuntimeModeName = 'bundled' | 'development';
export type AuthState = 'login' | 'apiKey' | 'external' | 'none' | 'unknown';
export type BrowserStateName = 'chrome' | 'installed' | 'missing';

export interface AuthStatus {
  /** login: a Claude login (claude.ai or Console); apiKey: an API key; external: Bedrock, Vertex and the like. */
  state: AuthState;
  /** The account's email, when logged in. */
  account?: string;
  organization?: string;
  /** Subscription, e.g. "Claude Max". */
  plan?: string;
  /** Where the key or token comes from (ANTHROPIC_API_KEY, apiKeyHelper, ...). */
  source?: string;
  provider?: string;
  message?: string;
}

export interface BrowserStatus {
  state: BrowserStateName;
  /** The browser binary, or the folder a download goes to. */
  path?: string;
  /** True when setup.installBrowser can fetch it. */
  canInstall: boolean;
}

export interface SetupCheckParams {
  /** Also ask the Claude CLI for the account (a few seconds; never a model call). */
  auth?: boolean;
}

export interface SetupCheckResult {
  mode: RuntimeModeName;
  /** The app build (`git describe`), or 'development'. */
  version: string;
  /** process.version of the node running the sidecar, and its path. */
  node: string;
  nodePath: string;
  /** Missing engine, plugin or talkc files, as sentences. Empty when complete. */
  problems: string[];
  /** The Agent SDK's native claude binary; absent when not installed. */
  claudeBinary?: string;
  /** The talkc Claude runs (bin/talkc in the app; core's cli.ts in development). */
  talkc: string;
  browser: BrowserStatus;
  auth?: AuthStatus;
}

export interface SetupInstallResult {
  ok: boolean;
  message?: string;
  browser: BrowserStatus;
}

export interface SetupProgressParams {
  task: 'browser';
  /** 0...1 */
  fraction: number;
  message: string;
}

export interface SetupMethods {
  'setup.check': { params: SetupCheckParams | undefined; result: SetupCheckResult };
  /** Downloads Playwright's headless Chromium into Application Support; progress as setup.progress. */
  'setup.installBrowser': { params: Empty | undefined; result: SetupInstallResult };
}
export type SetupMethodName = keyof SetupMethods;
export interface SetupNotifications { 'setup.progress': SetupProgressParams }
export type SetupNotificationName = keyof SetupNotifications;

export const SETUP_METHOD_NAMES: readonly SetupMethodName[] = ['setup.check', 'setup.installBrowser'];
export const SETUP_NOTIFICATION_NAMES: readonly SetupNotificationName[] = ['setup.progress'];

const checkBrowserStatus = (b: unknown, at: string) => shape(b, at, ['state', 'canInstall'], ['path'], (v) => [
  ...oneOf(v.state, ['chrome', 'installed', 'missing'], `${at}.state`),
  ...want(typeof v.canInstall === 'boolean', `${at}.canInstall: expected a boolean`),
  ...optStrAt(v, 'path', at),
]);
const AUTH_OPTIONAL = ['account', 'organization', 'plan', 'source', 'provider', 'message'];
const checkAuthStatus = (a: unknown, at: string) => shape(a, at, ['state'], AUTH_OPTIONAL, (v) => [
  ...oneOf(v.state, ['login', 'apiKey', 'external', 'none', 'unknown'], `${at}.state`),
  ...AUTH_OPTIONAL.flatMap((k) => optStrAt(v, k, at)),
]);

export const setupParamCheckers: { [M in SetupMethodName]: (p: unknown) => Problems } = {
  'setup.check': (p) => (p === undefined ? [] : shape(p, 'params', [], ['auth'], (v) => want(v.auth === undefined || typeof v.auth === 'boolean', 'params.auth: expected a boolean'))),
  'setup.installBrowser': (p) => checkEmpty(p),
};

export const setupResultCheckers: { [M in SetupMethodName]: (r: unknown) => Problems } = {
  'setup.check': (r) => shape(r, 'result', ['mode', 'version', 'node', 'nodePath', 'problems', 'talkc', 'browser'], ['claudeBinary', 'auth'], (v) => [
    ...oneOf(v.mode, ['bundled', 'development'], 'result.mode'),
    ...strs(v, ['version', 'node', 'nodePath', 'talkc'], 'result'),
    ...checkList(v.problems, 'result.problems', (x, at) => want(typeof x === 'string', `${at}: expected a string`)),
    ...optStrAt(v, 'claudeBinary', 'result'),
    ...checkBrowserStatus(v.browser, 'result.browser'),
    ...(v.auth === undefined ? [] : checkAuthStatus(v.auth, 'result.auth')),
  ]),
  'setup.installBrowser': (r) => shape(r, 'result', ['ok', 'browser'], ['message'], (v) => [
    ...want(typeof v.ok === 'boolean', 'result.ok: expected a boolean'),
    ...optStrAt(v, 'message', 'result'),
    ...checkBrowserStatus(v.browser, 'result.browser'),
  ]),
};

export const setupNotificationCheckers: { [N in SetupNotificationName]: (p: unknown) => Problems } = {
  'setup.progress': (p) => shape(p, 'params', ['task', 'fraction', 'message'], [], (v) => [
    ...oneOf(v.task, ['browser'], 'params.task'),
    ...want(isNum(v.fraction) && v.fraction >= 0 && v.fraction <= 1, 'params.fraction: expected a number in 0...1'),
    ...strs(v, ['message'], 'params'),
  ]),
};

// =======================================================================================
// Themes and fonts (docs/rpc.md "Themes and fonts"): sage-theme/1 packages (.talktheme
// folders), applying one to the open talk, and Google fonts embedded into assets/fonts.
// Fixtures: tests/rpc/themes/, checked by themes-protocol.test.ts and ThemeProtocolTests.swift.
// theme.validate, theme.save and fonts.search need no open talk and skip the request queue.
// =======================================================================================

/** theme.json of a .talktheme (sage-theme/1; the schema is @sage/core's ThemeSchema). */
export type ThemeDoc = Theme;

export interface ThemeValidateParams {
  /** An absolute path to a .talktheme folder, or ... */
  path?: string;
  /** ... a theme.json object. Exactly one of the two. */
  theme?: unknown;
}
export interface ThemeValidateResult {
  ok: boolean;
  /** `field.path: message`, empty when ok. */
  problems: string[];
  /** The parsed theme (when its theme.json is valid). */
  theme?: ThemeDoc;
  /** Font files the package should hold and does not (path only); they are downloaded on save or apply. */
  missingFonts: string[];
}

export interface ThemeSaveParams {
  /** Absolute path ending in .talktheme; created or replaced. */
  path: string;
  theme: unknown;
}
export interface ThemeSaveResult {
  path: string;
  theme: ThemeDoc;
  /** Package-relative font files (fonts/<file>.woff2). */
  fonts: string[];
}

export interface ThemeApplyParams {
  /** Absolute path of a .talktheme folder. */
  path: string;
}
export interface ThemeApplyResult {
  theme: ThemeDoc;
  /** Talk-relative font files the theme embeds (assets/fonts/...). */
  fonts: string[];
  /** As talk.edit: talk.revert with edit.inverse restores the theme.css that was there. */
  edit: EditResult;
}

export interface ThemeExtractParams {
  /** Write the talk's theme there as a .talktheme (absolute, ending in .talktheme). Absent: only return it. */
  path?: string;
  id?: string;
  name?: string;
  description?: string;
}
export interface ThemeExtractResult {
  theme: ThemeDoc;
  path?: string;
  fonts: string[];
}

export interface FontInfoWire {
  id: string;
  family: string;
  category: string;
  weights: number[];
  styles: string[];
  subsets: string[];
  defSubset: string;
  variable: boolean;
  license: string;
}
export interface FontsSearchParams {
  /** Family name or part of it; empty: a suggested list. */
  query: string;
  category?: string;
  /** Default 40, at most 200. */
  limit?: number;
}
export interface FontsSearchResult {
  fonts: FontInfoWire[];
  /** Where the catalog came from: the cache, the network, or a stale cache (offline). */
  catalog: 'cache' | 'network' | 'stale';
}

export interface FontsAddParams {
  /** Fontsource id from fonts.search. */
  id: string;
  /** Default: 400 and 700 where the font has them. */
  weights?: number[];
  /** Default ['normal']. */
  styles?: ('normal' | 'italic')[];
  /** Default latin. */
  subset?: string;
}
export interface FontsAddResult {
  family: string;
  /** The CSS font-family value to use: the family quoted, then a fallback for its category. */
  fontFamily: string;
  /** Talk-relative files (assets/fonts/...). */
  files: string[];
  edit: EditResult;
}

export interface EmbeddedFont { family: string; id: string; subset: string; weights: number[]; styles: string[]; files: string[] }
export interface FontsListResult { fonts: EmbeddedFont[] }

export interface ThemeMethods {
  'theme.validate': { params: ThemeValidateParams; result: ThemeValidateResult };
  /** Writes a .talktheme (theme.json, generated theme.css, fonts/ downloaded as needed). */
  'theme.save': { params: ThemeSaveParams; result: ThemeSaveResult };
  /** Restyles the open talk: fonts into assets/fonts, the theme blocks into theme.css, then rebuilds. */
  'theme.apply': { params: ThemeApplyParams; result: ThemeApplyResult };
  /** The open talk's current theme; with path, saved as a .talktheme. */
  'theme.extract': { params: ThemeExtractParams | undefined; result: ThemeExtractResult };
  'fonts.search': { params: FontsSearchParams; result: FontsSearchResult };
  /** Downloads a Google font into assets/fonts and adds its @font-face rules (the fonts block). */
  'fonts.add': { params: FontsAddParams; result: FontsAddResult };
  'fonts.list': { params: Empty | undefined; result: FontsListResult };
}
export type ThemeMethodName = keyof ThemeMethods;
export const THEME_METHOD_NAMES: readonly ThemeMethodName[] = ['theme.validate', 'theme.save', 'theme.apply', 'theme.extract', 'fonts.search', 'fonts.add', 'fonts.list'];
/** These need no open talk and skip the request queue. */
export const THEME_CONCURRENT: readonly ThemeMethodName[] = ['theme.validate', 'theme.save', 'fonts.search'];

export const ThemeErrorCode = {
  /** theme.save / theme.apply: the theme does not validate. data.problems. */
  ThemeInvalid: -32030,
  /** A font could not be found, embedded (license) or downloaded. data.code: unknown-font, license, variant, network, not-woff2. */
  FontFailed: -32031,
} as const;

const themePath = (v: unknown) => absPath(v) && String(v).endsWith('.talktheme') && !String(v).split('/').includes('..');
const isWeight = (w: unknown) => isInt(w) && w >= 100 && w <= 900 && w % 100 === 0;
const FONT_STYLES = ['normal', 'italic'];
const checkThemeDoc = (v: unknown, at: string): Problems => parseTheme(v).problems.map((p) => `${at}.${p}`);
const checkFontInfo = (x: unknown, at: string) => shape(x, at, ['id', 'family', 'category', 'weights', 'styles', 'subsets', 'defSubset', 'variable', 'license'], [], (f) => [
  ...strs(f, ['id', 'family', 'category', 'defSubset', 'license'], at),
  ...checkList(f.weights, `${at}.weights`, (w, a) => want(isInt(w), `${a}: expected an integer`)),
  ...strList(f.styles, `${at}.styles`), ...strList(f.subsets, `${at}.subsets`),
  ...want(typeof f.variable === 'boolean', `${at}.variable: expected a boolean`),
]);
const fontFiles = (v: unknown, at: string, prefix: string) => checkList(v, at, (x, a) => want(typeof x === 'string' && x.startsWith(prefix) && x.endsWith('.woff2') && !x.includes('..'), `${a}: expected ${prefix}<file>.woff2`));

export const themeParamCheckers: { [M in ThemeMethodName]: (p: unknown) => Problems } = {
  'theme.validate': (p) => shape(p, 'params', [], ['path', 'theme'], (v) => [
    ...want((v.path === undefined) !== (v.theme === undefined), 'params: expected exactly one of path, theme'),
    ...want(v.path === undefined || themePath(v.path), 'params.path: expected an absolute .talktheme path'),
  ]),
  'theme.save': (p) => shape(p, 'params', ['path', 'theme'], [], (v) => [
    ...want(themePath(v.path), 'params.path: expected an absolute .talktheme path'),
    ...want(isObj(v.theme), 'params.theme: expected an object'),
  ]),
  'theme.apply': (p) => shape(p, 'params', ['path'], [], (v) => want(themePath(v.path), 'params.path: expected an absolute .talktheme path')),
  'theme.extract': (p) => (p === undefined ? [] : shape(p, 'params', [], ['path', 'id', 'name', 'description'], (v) => [
    ...want(v.path === undefined || themePath(v.path), 'params.path: expected an absolute .talktheme path'),
    ...want(v.id === undefined || (typeof v.id === 'string' && /^[a-z0-9][a-z0-9-]{0,62}$/.test(v.id)), 'params.id: expected lowercase letters, digits and -'),
    ...optStrAt(v, 'name', 'params'), ...optStrAt(v, 'description', 'params'),
  ])),
  'fonts.search': (p) => shape(p, 'params', ['query'], ['category', 'limit'], (v) => [
    ...want(typeof v.query === 'string' && v.query.length <= 200, 'params.query: expected a string'),
    ...optStrAt(v, 'category', 'params'),
    ...want(v.limit === undefined || (isInt(v.limit) && v.limit >= 1 && v.limit <= 200), 'params.limit: expected 1...200'),
  ]),
  'fonts.add': (p) => shape(p, 'params', ['id'], ['weights', 'styles', 'subset'], (v) => [
    ...want(typeof v.id === 'string' && /^[a-z0-9][a-z0-9-]{0,62}$/.test(v.id), 'params.id: expected a Fontsource id'),
    ...want(v.weights === undefined || (Array.isArray(v.weights) && v.weights.length > 0 && v.weights.every(isWeight)), 'params.weights: expected weights 100...900'),
    ...want(v.styles === undefined || (Array.isArray(v.styles) && v.styles.length > 0 && v.styles.every((s) => FONT_STYLES.includes(s as string))), "params.styles: expected 'normal' and/or 'italic'"),
    ...want(v.subset === undefined || (typeof v.subset === 'string' && /^[a-z0-9-]+$/.test(v.subset)), 'params.subset: expected a subset name'),
  ]),
  'fonts.list': (p) => checkEmpty(p),
};

export const themeResultCheckers: { [M in ThemeMethodName]: (r: unknown) => Problems } = {
  'theme.validate': (r) => shape(r, 'result', ['ok', 'problems', 'missingFonts'], ['theme'], (v) => [
    ...want(typeof v.ok === 'boolean', 'result.ok: expected a boolean'),
    ...strList(v.problems, 'result.problems'),
    ...(v.theme === undefined ? [] : checkThemeDoc(v.theme, 'result.theme')),
    ...fontFiles(v.missingFonts, 'result.missingFonts', 'fonts/'),
  ]),
  'theme.save': (r) => shape(r, 'result', ['path', 'theme', 'fonts'], [], (v) => [
    ...want(themePath(v.path), 'result.path: expected an absolute .talktheme path'),
    ...checkThemeDoc(v.theme, 'result.theme'),
    ...fontFiles(v.fonts, 'result.fonts', 'fonts/'),
  ]),
  'theme.apply': (r) => shape(r, 'result', ['theme', 'fonts', 'edit'], [], (v) => [
    ...checkThemeDoc(v.theme, 'result.theme'),
    ...fontFiles(v.fonts, 'result.fonts', 'assets/fonts/'),
    ...checkEditResult(v.edit).map((p) => p.replace(/^result/, 'result.edit')),
  ]),
  'theme.extract': (r) => shape(r, 'result', ['theme', 'fonts'], ['path'], (v) => [
    ...checkThemeDoc(v.theme, 'result.theme'),
    ...want(v.path === undefined || themePath(v.path), 'result.path: expected an absolute .talktheme path'),
    ...fontFiles(v.fonts, 'result.fonts', 'fonts/'),
  ]),
  'fonts.search': (r) => shape(r, 'result', ['fonts', 'catalog'], [], (v) => [
    ...checkList(v.fonts, 'result.fonts', checkFontInfo),
    ...oneOf(v.catalog, ['cache', 'network', 'stale'], 'result.catalog'),
  ]),
  'fonts.add': (r) => shape(r, 'result', ['family', 'fontFamily', 'files', 'edit'], [], (v) => [
    ...strs(v, ['family', 'fontFamily'], 'result'),
    ...fontFiles(v.files, 'result.files', 'assets/fonts/'),
    ...checkEditResult(v.edit).map((p) => p.replace(/^result/, 'result.edit')),
  ]),
  'fonts.list': (r) => shape(r, 'result', ['fonts'], [], (v) => checkList(v.fonts, 'result.fonts', (x, at) => shape(x, at, ['family', 'id', 'subset', 'weights', 'styles', 'files'], [], (f) => [
    ...strs(f, ['family', 'id', 'subset'], at),
    ...checkList(f.weights, `${at}.weights`, (w, a) => want(isWeight(w), `${a}: expected a weight`)),
    ...strList(f.styles, `${at}.styles`),
    ...fontFiles(f.files, `${at}.files`, 'assets/fonts/'),
  ]))),
};

// =======================================================================================
// Build (docs/rpc.md "Build"): reading one element of the open talk, and adding image bytes
// to its assets/, and talk.compose turning an intent into exact EditParams. Fixtures: tests/rpc/build/, checked
// by build-protocol.test.ts. These are not in METHOD_NAMES; their failures are EditFailed
// with a data.code (no-element, unsupported-image, unsafe-svg, unsafe-asset-dir).
// =======================================================================================

export interface ElementParams {
  /** An element id in some scene file, without '#'. */
  id: string;
}
/** A talk.json build step whose sel names the element or one of its descendants. */
export interface ElementBuild {
  /** `chapter.beat`. */
  beat: string;
  /** Index of the step in that beat's builds. */
  index: number;
  step: { sel: string; [key: string]: unknown };
}
export interface ElementResult {
  /** Talk-relative scene file holding the element. */
  scene: string;
  /** Id of that scene's root element. */
  root: string;
  /** The element's outerHTML as written in the scene file. */
  html: string;
  /** The element's id and its descendants' ids, in document order. */
  ids: string[];
  /** Its data-made value: made in the app, by Claude, or by hand (null). */
  made: 'app' | 'claude' | null;
  builds: ElementBuild[];
}

export interface AssetsAddParams {
  /** The original file name, used for the slug only; never read as a path. */
  name: string;
  /** The file's bytes, base64. The app reads the file the person chose. */
  data: string;
}
export interface AssetsAddResult {
  /** Talk-relative: assets/<slug>-<sha8>.<ext>. */
  path: string;
  /** Natural size in CSS pixels (an SVG may give fractions). */
  width: number;
  height: number;
  /** The same bytes were already there; nothing was written. */
  existed: boolean;
}

/** A new element, entering at `beat` and leaving at the first beat of the next chapter in its cut. */
export interface ComposeInsertIntent {
  intent: 'insert'; kind: PrimitiveKind | 'arrow';
  /** `chapter.beat`; root defaults to the only .scene root of that chapter's scene. */
  beat: string; root?: string; box?: PrimitiveBox;
  /** Arrow only: both endpoints or neither. `at` centres a default box or arrow; `natural` fits an image. */
  from?: ArrowPoint; to?: ArrowPoint; head?: ArrowHead; at?: ArrowPoint; natural?: { w: number; h: number };
  text?: string; src?: string; alt?: string;
}
/** A fresh id for a new element of `kind` under `root`, unused in every scene. */
export interface ComposeIdIntent { intent: 'id'; root: string; kind: PrimitiveKind | 'arrow' | 'group' }
/** Elements to delete: ids (one batch with their steps removed), or one address alone (a plain deleteElement). */
export interface ComposeDeleteIntent { intent: 'delete'; ids: string[] }
/**
 * Copies pasted into a .scene root, moved by dx, dy (default PASTE_OFFSET each): the elements `ids`
 * (root defaults to each one's own), or one `html` fragment into `root`. steps (default true) also
 * copies the talk.json steps naming the source ids, remapped to the new ids.
 */
export interface ComposeDuplicateIntent { intent: 'duplicate'; ids?: string[]; html?: string; root?: string; dx?: number; dy?: number; steps?: boolean }
export type ConnectEnd = 'from' | 'to';
/**
 * A connector drawn between elements (the canvas connect message plus its beat): at least one end attached,
 * d in stage px. It goes in the <root>-x-wires layer and enters at `beat` like an insert; route defaults to straight.
 */
export interface ComposeConnectIntent {
  intent: 'connect'; beat: string; root: string; from?: string; to?: string;
  anchors: { from?: string; to?: string }; d: string; heads: readonly ConnectEnd[]; route?: string;
}
/** A free arrow (as insert placed it) turned into a connector keeping its id, stroke and width, in its root's wire layer. */
export type ComposeArrowToConnectorIntent = { intent: 'arrowToConnector'; id: string } & Omit<ComposeConnectIntent, 'intent' | 'beat' | 'root'>;
export type ComposeIntent = ComposeInsertIntent | ComposeIdIntent | ComposeDeleteIntent | ComposeDuplicateIntent | ComposeConnectIntent | ComposeArrowToConnectorIntent;
/** Over RPC made is always 'app'; in-process callers (Claude's tools) may pass 'claude'. */
export type ComposeParams = ComposeIntent & { made?: 'app' };
/** op (insert, duplicate, connect and arrowToConnector) is a talk.edit batch, one undo step, to apply before the next compose; ids are the new element ids. */
export interface ComposeResult { op?: { op: 'batch'; args: EditOps['batch'] }; ids: string[] }
/** A JS motion site that animates a deleted element; it stays in the motion file. */
export interface JsRef { beat: string; file: string; range: [number, number]; method: string; sel: string | null }
/** A build step an address delete leaves: it targets an id inside the element, or names a class in it. */
export interface StepRef { beat: string; index: number; sel: string }
export interface ComposeDeleteResult {
  op: { op: 'batch'; args: EditOps['batch'] } | { op: 'deleteElement'; args: EditOps['deleteElement'] };
  jsRefs: JsRef[];
  /** An address only. */
  stepRefs?: StepRef[];
}

export interface BuildMethods {
  'talk.element': { params: ElementParams; result: ElementResult };
  'assets.add': { params: AssetsAddParams; result: AssetsAddResult };
  'talk.compose': { params: ComposeParams; result: ComposeResult | ComposeDeleteResult };
}
export type BuildMethodName = keyof BuildMethods;
export const BUILD_METHOD_NAMES: readonly BuildMethodName[] = ['talk.element', 'assets.add', 'talk.compose'];

const ELEMENT_ID = /^[A-Za-z_][A-Za-z0-9_-]{0,127}$/;
// Linear on purpose: a grouped, repeated pattern overflows V8's stack on a few MB of input.
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
/** The 20 MB decoded cap of an added asset. */
export const ASSET_MAX_BYTES = 20 * 1024 * 1024;
const decodedLength = (v: string) => (v.length / 4) * 3 - (v.endsWith('==') ? 2 : v.endsWith('=') ? 1 : 0);
const base64 = (v: unknown) =>
  typeof v === 'string' && v.length > 0 && v.length % 4 === 0 && decodedLength(v) <= ASSET_MAX_BYTES && BASE64.test(v);
/** The element id rule of talk.element (and of Claude's talk_element): at most 128 chars. */
export const isElementId = (v: unknown): v is string => typeof v === 'string' && ELEMENT_ID.test(v);
/** An id the wire carries: the same rule as isElementId. */
export const elementId = isElementId;
const fileName = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 255 && !/[/\\\0]/.test(v);
const posNum = (v: unknown) => isNum(v) && v > 0;
const checkElementBuild = (x: unknown, at: string) => shape(x, at, ['beat', 'index', 'step'], [], (b) => [
  ...strs(b, ['beat'], at),
  ...want(isInt(b.index) && b.index >= 0, `${at}.index: expected an index`),
  ...(isObj(b.step) ? want(typeof b.step.sel === 'string', `${at}.step.sel: expected a string`) : [`${at}.step: expected an object`]),
]);

const isSize = (v: unknown) => isObj(v) && keys(v, 'size', ['w', 'h']).length === 0 && posNum(v.w) && posNum(v.h);
type ArgSpec = Record<string, [boolean, (v: unknown) => boolean, string]>;
const COMPOSE_COMMON: ArgSpec = {
  intent: [true, isStr, 'insert or id'], kind: [true, isOneOf(INSERT_KINDS), INSERT_KINDS.join(', ')],
  made: [false, (v) => v === 'app', "'app' (only in-process callers pass 'claude')"],
};
const COMPOSE_INSERT: ArgSpec = {
  ...COMPOSE_COMMON, beat: [true, isStr, 'a beat ref'], root: [false, elementId, 'an element id'], box: [false, isBox, '{x, y, w, h} as finite numbers'],
  from: [false, isPoint, 'a point {x, y}'], to: [false, isPoint, 'a point {x, y}'], head: [false, isHead, 'end, both or none'], at: [false, isPoint, 'a point {x, y}'],
  text: [false, isStr, 'a string'], src: [false, isStr, 'a string'], alt: [false, isStr, 'a string'], natural: [false, isSize, '{w, h} as positive numbers'],
};
const ID_KINDS: readonly string[] = [...INSERT_KINDS, 'group'];
const COMPOSE_ID: ArgSpec = { ...COMPOSE_COMMON, root: [true, elementId, 'an element id'], kind: [true, isOneOf(ID_KINDS), ID_KINDS.join(', ')] };
const isDeleteKey = (v: unknown) => elementId(v) || (isStr(v) && parseAddress(v) !== null);
const COMPOSE_DELETE: ArgSpec = { intent: COMPOSE_COMMON.intent!, made: COMPOSE_COMMON.made!, ids: [true, Array.isArray, 'an array'] };
const checkComposeDelete = (v: Record<string, unknown>): Problems => [
  ...checkArgsShape(v, 'params', COMPOSE_DELETE),
  ...(Array.isArray(v.ids) ? want(v.ids.length > 0, 'params.ids: expected at least one element id or address') : []),
  ...(Array.isArray(v.ids) ? checkList(v.ids, 'params.ids', (x, at) => want(isDeleteKey(x), `${at}: expected an element id or address`)) : []),
];
const isJsRange = (v: unknown) => Array.isArray(v) && v.length === 2 && v.every((n) => isInt(n) && n >= 0) && v[0] <= v[1];
const checkJsRef = (x: unknown, at: string) => shape(x, at, ['beat', 'file', 'range', 'method', 'sel'], [], (j) => [
  ...strs(j, ['beat', 'file', 'method'], at), ...want(isJsRange(j.range), `${at}.range: expected [start, end]`),
  ...want(j.sel === null || isStr(j.sel), `${at}.sel: expected a string or null`),
]);
const checkStepRef = (x: unknown, at: string) => shape(x, at, ['beat', 'index', 'sel'], [], (j) => [
  ...strs(j, ['beat', 'sel'], at), ...want(isInt(j.index) && j.index >= 0, `${at}.index: expected an index`),
]);
const checkComposeDeleteResult = (r: unknown): Problems => shape(r, 'result', ['op', 'jsRefs'], ['stepRefs'], (v) => [
  ...checkEditOp(v.op, 'result.op'),
  ...want(isObj(v.op) && (v.op.op === 'batch' || v.op.op === 'deleteElement'), 'result.op: expected a batch or a deleteElement'),
  ...(isObj(v.op) && v.op.op === 'batch' && isObj(v.op.args) && Array.isArray(v.op.args.ops) ? checkList(v.op.args.ops, 'result.op.args.ops', (o, at) => want(
    isObj(o) && (o.op === 'setBuilds' || (o.op === 'deleteElement' && isObj(o.args) && elementId(o.args.id))), `${at}: expected a deleteElement by id or a setBuilds`)) : []),
  ...checkList(v.jsRefs, 'result.jsRefs', checkJsRef),
  ...(v.stepRefs === undefined ? [] : checkList(v.stepRefs, 'result.stepRefs', checkStepRef)),
]);
const COMPOSE_DUPLICATE: ArgSpec = {
  intent: COMPOSE_COMMON.intent!, made: COMPOSE_COMMON.made!, root: [false, elementId, 'an element id'],
  ids: [false, (v) => Array.isArray(v) && v.length > 0 && v.length <= MAX_BATCH_OPS && v.every(elementId), `1 to ${MAX_BATCH_OPS} element ids`],
  html: [false, (v) => isStr(v) && Buffer.byteLength(v, 'utf8') <= MAX_PASTE_HTML, 'a string of at most 256 KB'],
  dx: [false, isNum, 'a finite number'], dy: [false, isNum, 'a finite number'], steps: [false, isBool, 'a boolean'],
};
const checkComposeDuplicate = (v: Record<string, unknown>): Problems => [
  ...checkArgsShape(v, 'params', COMPOSE_DUPLICATE),
  ...want('ids' in v ? !('html' in v) : 'html' in v && 'root' in v, 'params: a duplicate takes ids or html with a root'),
];
const isHeads = (v: unknown) => Array.isArray(v) && v.every((e) => e === 'from' || e === 'to') && new Set(v).size === v.length;
const COMPOSE_CONNECT: ArgSpec = {
  intent: COMPOSE_COMMON.intent!, made: COMPOSE_COMMON.made!, beat: [true, isStr, 'a beat ref'], root: [true, elementId, 'an element id'],
  from: [false, elementId, 'an element id'], to: [false, elementId, 'an element id'], anchors: [true, isObj, 'an object'],
  d: [true, isStr, 'a string'], heads: [true, isHeads, 'distinct ends, from or to'], route: [false, isStr, 'a string'],
};
const { beat: _beat, root: _root, ...CONNECT_WIRE } = COMPOSE_CONNECT;
const COMPOSE_ARROW_TO_CONNECTOR: ArgSpec = { ...CONNECT_WIRE, id: [true, elementId, 'an element id'] };
const checkComposeConnect = (v: Record<string, unknown>, spec = COMPOSE_CONNECT): Problems => [
  ...checkArgsShape(v, 'params', spec),
  ...(isObj(v.anchors) ? shape(v.anchors, 'params.anchors', [], ['from', 'to'], (a) => strs(a, ['from', 'to'].filter((k) => k in a), 'params.anchors')) : []),
  ...want('from' in v || 'to' in v, 'params: a connector needs from or to'),
];
const checkComposeInsert = (v: Record<string, unknown>): Problems => [
  ...checkArgsShape(v, 'params', COMPOSE_INSERT),
  ...want(v.kind === 'arrow' || !['from', 'to', 'head'].some((k) => k in v), 'params: only an arrow takes from, to and head'),
  ...want(v.kind !== 'arrow' || !['box', 'natural'].some((k) => k in v), 'params: an arrow takes no box or natural'),
  ...want(v.kind === 'image' || !['src', 'alt'].some((k) => k in v), 'params: only an image takes src and alt'),
  ...want(v.kind !== 'image' || 'src' in v, 'params: an image needs a src'),
  ...want(v.kind === 'text' || !('text' in v), 'params: only a text takes text'),
];
/** The id an insert, paste or SVG insert creates; none for a connector's wire layer, which only holds them. */
const createdId = (o: unknown): unknown[] => {
  if (!isObj(o) || !isObj(o.args)) return [];
  if (o.op === 'insertElement' || o.op === 'pasteElement') return [o.args.id];
  const attrs = o.op === 'insertSvgElement' && isObj(o.args.attrs) ? o.args.attrs : undefined;
  return attrs && attrs.class !== 'x-wires' ? [attrs.id] : [];
};
/** The ids of the elements a composed batch creates, in order. */
const createdIds = (op: unknown): unknown[] =>
  isObj(op) && isObj(op.args) && Array.isArray(op.args.ops) ? op.args.ops.flatMap(createdId) : [];
/** The composed op exactly as talk.edit checks it, a batch, and `ids` naming the elements it creates. */
const checkComposedBatch = (v: unknown, ids: unknown): Problems => [
  ...checkEditOp(v, 'result.op'), ...want(isObj(v) && v.op === 'batch', 'result.op: expected a batch'),
  ...want(JSON.stringify(createdIds(v)) === JSON.stringify(ids), 'result.ids: expected the ids of the new elements'),
];

export const buildParamCheckers: { [M in BuildMethodName]: (p: unknown) => Problems } = {
  'talk.compose': (p) => !isObj(p) ? ['params: expected an object']
    : p.intent === 'insert' ? checkComposeInsert(p)
      : p.intent === 'id' ? checkArgsShape(p, 'params', COMPOSE_ID)
        : p.intent === 'delete' ? checkComposeDelete(p)
          : p.intent === 'duplicate' ? checkComposeDuplicate(p)
            : p.intent === 'connect' ? checkComposeConnect(p)
              : p.intent === 'arrowToConnector' ? checkComposeConnect(p, COMPOSE_ARROW_TO_CONNECTOR)
                : ['params.intent: expected insert, id, delete, duplicate, connect or arrowToConnector'],
  'talk.element': (p) => shape(p, 'params', ['id'], [], (v) => want(isElementId(v.id), 'params.id: expected an element id')),
  'assets.add': (p) => shape(p, 'params', ['name', 'data'], [], (v) => [
    ...want(fileName(v.name), "params.name: expected a file name without '/'"),
    ...want(base64(v.data), 'params.data: expected base64 of at most 20 MB'),
  ]),
};

export const buildResultCheckers: { [M in BuildMethodName]: (r: unknown) => Problems } = {
  'talk.compose': (r) => isObj(r) && 'jsRefs' in r ? checkComposeDeleteResult(r) : shape(r, 'result', ['ids'], ['op'], (v) => [
    ...checkList(v.ids, 'result.ids', (x, at) => want(elementId(x), `${at}: expected an element id`)),
    ...(v.op === undefined ? [] : checkComposedBatch(v.op, v.ids)),
  ]),
  'talk.element': (r) => shape(r, 'result', ['scene', 'root', 'html', 'ids', 'made', 'builds'], [], (v) => [
    ...strs(v, ['scene', 'root', 'html'], 'result'),
    ...checkList(v.ids, 'result.ids', (x, at) => want(typeof x === 'string' && x.length > 0, `${at}: expected a non-empty id`)),
    ...want(v.made === null || v.made === 'app' || v.made === 'claude', "result.made: expected 'app', 'claude' or null"),
    ...checkList(v.builds, 'result.builds', checkElementBuild),
  ]),
  'assets.add': (r) => shape(r, 'result', ['path', 'width', 'height', 'existed'], [], (v) => [
    ...want(typeof v.path === 'string' && /^assets\/[^/]+$/.test(v.path) && !v.path.includes('..'), 'result.path: expected assets/<file>'),
    ...want(posNum(v.width), 'result.width: expected a positive number'),
    ...want(posNum(v.height), 'result.height: expected a positive number'),
    ...want(typeof v.existed === 'boolean', 'result.existed: expected a boolean'),
  ]),
};

// =======================================================================================
// Presets (sage-preset/1): the built-in, talk and personal library presets the Timing picker
// offers, one document, and its expansion into the calls the runtime and the preview play.
// Fixtures: tests/rpc/presets/ (a subfolder: the Mac app has no preset UI), checked by
// presets-protocol.test.ts and app-core's preset-protocol.ts. Implementation: src/presets/.
// =======================================================================================

/** Where a preset lives: built into the app, the open talk's presets member, or the personal library.
 *  The single definition: presets/library.ts aliases it as LibraryScope. */
export type PresetWireScope = PresetScope | 'library';
export const PRESET_SCOPES: readonly PresetWireScope[] = ['builtin', 'talk', 'library'];

export interface PresetSummary {
  id: string;
  scope: PresetWireScope;
  name: string;
  category: Preset['category'];
  dur: number;
  description?: string;
  made?: 'app' | 'claude';
  /** Library presets: the absolute .sagepreset file. */
  path?: string;
}
export interface PresetsListResult {
  /** Built-in, then talk, then library presets; a talk preset shadows a built-in of the same id. */
  presets: PresetSummary[];
  /** The talk's presets member: `presets.<id>.field: message` for documents that do not parse. */
  problems: string[];
  /** Library files skipped, and why. */
  notes: string[];
}
export interface PresetsGetParams { id: string; scope: PresetWireScope }
export interface PresetsGetResult { id: string; scope: PresetWireScope; doc: Preset; path?: string }
export interface PresetsExpandParams {
  /** A preset by id and scope, or ... */
  id?: string;
  scope?: PresetWireScope;
  /** ... a draft document (the preset editor). Exactly one of id, doc. */
  doc?: unknown;
  /** Step overrides; bad values fall back to defaults with a problem. */
  params?: Record<string, unknown>;
  dur?: number;
}
export interface PresetsSaveParams { doc: unknown; replace: boolean }
export interface PresetsImportParams { text: string }
export interface PresetsWriteResult { id: string; scope: 'library'; doc: Preset; path: string }
export interface PresetsExportResult { text: string; filename: string }
export interface PresetsExpandResult {
  /** null when any call fails to evaluate (problems say why). */
  calls: LoweredCall[] | null;
  problems: string[];
}

export interface PresetMethods {
  /** Works with no talk open (built-in and library presets only). */
  'presets.list': { params: Empty | undefined; result: PresetsListResult };
  /** PresetInvalid when no preset has that id in that scope. */
  'presets.get': { params: PresetsGetParams; result: PresetsGetResult };
  /** PresetInvalid (data.problems) for an unknown id or a doc that does not parse. */
  'presets.expand': { params: PresetsExpandParams; result: PresetsExpandResult };
  /** Writes doc into the library. PresetInvalid for an invalid doc, or a taken id with replace false. */
  'presets.save': { params: PresetsSaveParams; result: PresetsWriteResult };
  /** Preset text (never a path) into the library; a taken id becomes id-2, id-3 and so on. */
  'presets.import': { params: PresetsImportParams; result: PresetsWriteResult };
  /** The canonical text of a preset, for the main process to write where the user chose. */
  'presets.export': { params: PresetsGetParams; result: PresetsExportResult };
}
export type PresetMethodName = keyof PresetMethods;
export const PRESET_METHOD_NAMES: readonly PresetMethodName[] = [
  'presets.list', 'presets.get', 'presets.expand', 'presets.save', 'presets.import', 'presets.export',
];
/** The preview expands on every debounced change, so it must not wait behind a build. list and get
 *  are queued so they see the talk's presets after an earlier edit. expand by id with scope 'talk'
 *  may therefore run against the talk as it was before an edit still in the queue: it can be one
 *  edit stale, and the preview re-expands on its next debounce. The doc form has no such dependency. */
export const PRESET_CONCURRENT: readonly PresetMethodName[] = ['presets.expand'];

export const PresetErrorCode = {
  /** An unknown preset id, or a document that is not valid sage-preset/1. data.problems. */
  PresetInvalid: -32040,
} as const;

/** Keeps <id>.sagepreset well under the 255 byte filename limit. */
export const MAX_PRESET_ID = 128;
/** The largest preset text import takes and export gives, as for a library file. */
export const MAX_PRESET_TEXT = 64 * 1024;
const presetText = (v: unknown, at: string) => (!isStr(v) ? [`${at}: expected a string`]
  : want(Buffer.byteLength(v, 'utf8') <= MAX_PRESET_TEXT, `${at}: expected at most 64 KB of text`));
const presetId = (v: unknown) => typeof v === 'string' && v.length <= MAX_PRESET_ID && PRESET_ID.test(v);
const presetPath = (v: unknown) => absPath(v) && String(v).endsWith('.sagepreset') && !String(v).split('/').includes('..');
const checkPresetDoc = (v: unknown, at: string): Problems => parsePreset(v).problems.map((p) => `${at}.${p.replace(/^preset:\s*/, '')}`);
const checkScopeAndPath = (v: Record<string, unknown>, at: string) => [
  ...want(presetId(v.id), `${at}.id: expected a preset id`),
  ...oneOf(v.scope, PRESET_SCOPES, `${at}.scope`),
  ...want(v.path === undefined || presetPath(v.path), `${at}.path: expected an absolute .sagepreset path`),
];
/** Results carry path exactly for library presets. */
const checkResultPath = (v: Record<string, unknown>, at: string) => v.scope === 'library'
  ? want(v.path !== undefined, `${at}.path: required for library presets`)
  : want(v.path === undefined, `${at}.path: only for library presets`);
const checkGetResult = (v: Record<string, unknown>) => [
  ...checkScopeAndPath(v, 'result'), ...checkResultPath(v, 'result'), ...checkPresetDoc(v.doc, 'result.doc'),
  ...want(!isObj(v.doc) || v.doc.id === v.id, 'result.doc.id: must equal result.id'),
];
const checkWriteResult = (r: unknown) => shape(r, 'result', ['id', 'scope', 'doc', 'path'], [], (v) => [
  ...want(v.scope === 'library', 'result.scope: expected library'), ...(v.scope === 'library' ? checkGetResult(v) : []),
]);
const checkSummary = (x: unknown, at: string) => shape(x, at, ['id', 'scope', 'name', 'category', 'dur'], ['description', 'made', 'path'], (s) => [
  ...checkScopeAndPath(s, at), ...checkResultPath(s, at), ...strs(s, ['name'], at), ...optStrAt(s, 'description', at),
  ...oneOf(s.category, CATEGORIES, `${at}.category`),
  ...want(isNum(s.dur) && s.dur > 0, `${at}.dur: expected positive seconds`),
  ...want(s.made === undefined || s.made === 'app' || s.made === 'claude', `${at}.made: bad value`),
]);
/** A CSS-bound string must pass the same cssProblem guard the expander applies. */
const safeCss = (v: unknown, at: string): Problems => {
  if (!isStr(v)) return [`${at}: expected a string`];
  const problem = cssProblem(v);
  return problem === null ? [] : [`${at}: ${problem}`];
};
const checkKfValue = (x: unknown, at: string) => (isNum(x) ? [] : isStr(x) ? safeCss(x, at) : [`${at}: expected numbers and strings`]);
const checkKeyframe = (k: unknown, at: string) => shape(k, at, [], [...KEYFRAME_PROPS], (f) =>
  Object.entries(f).flatMap(([prop, x]) => checkKfValue(x, `${at}.${prop}`)));
const isSub = (v: unknown) => isStr(v) && v.length <= MAX_SUB && SUB_SELECTOR.test(v);
const checkLoweredCall = (x: unknown, at: string) => shape(x, at, ['fn', 'at', 'dur', 'kf', 'kind', 'rel'], ['sub', 'ease', 'stagger'], (c) => [
  ...oneOf(c.fn, LOWERED_FNS, `${at}.fn`),
  ...want(isNum(c.at) && c.at >= 0, `${at}.at: expected seconds >= 0`),
  ...want(isNum(c.dur) && c.dur > 0, `${at}.dur: expected positive seconds`),
  ...want(!Array.isArray(c.kf) || c.kf.length > 0, `${at}.kf: expected at least one keyframe`),
  ...checkList(c.kf, `${at}.kf`, checkKeyframe),
  ...oneOf(c.kind, CATEGORIES, `${at}.kind`),
  ...checkList(c.rel, `${at}.rel`, (r, a) => oneOf(r, RELATIVE_PROPS, a)),
  ...want(!Array.isArray(c.rel) || new Set(c.rel).size === c.rel.length, `${at}.rel: duplicate entries`),
  ...want(c.sub === undefined || isSub(c.sub), `${at}.sub: expected a class suffix like " .w"`),
  ...(c.ease === undefined ? [] : safeCss(c.ease, `${at}.ease`)),
  ...want(c.stagger === undefined || (isNum(c.stagger) && c.stagger >= 0), `${at}.stagger: expected seconds >= 0`),
]);

export const presetParamCheckers: { [M in PresetMethodName]: (p: unknown) => Problems } = {
  'presets.list': (p) => checkEmpty(p),
  'presets.get': (p) => shape(p, 'params', ['id', 'scope'], [], (v) => checkScopeAndPath(v, 'params')),
  'presets.expand': (p) => shape(p, 'params', [], ['id', 'scope', 'doc', 'params', 'dur'], (v) => {
    if ((v.id === undefined) === (v.doc === undefined)) return ['params: expected exactly one of id, doc'];
    return [
      ...(v.doc === undefined ? checkScopeAndPath(v, 'params') : [
        ...want(isObj(v.doc), 'params.doc: expected an object'),
        ...want(v.scope === undefined, 'params.scope: only with id'),
      ]),
      ...want(v.params === undefined || isObj(v.params), 'params.params: expected an object'),
      ...want(v.dur === undefined || (isNum(v.dur) && v.dur > 0 && v.dur <= MAX_SECONDS), `params.dur: expected seconds in (0, ${MAX_SECONDS}]`),
    ];
  }),
  'presets.save': (p) => shape(p, 'params', ['doc', 'replace'], [], (v) => [
    ...want(isObj(v.doc), 'params.doc: expected an object'),
    ...want(typeof v.replace === 'boolean', 'params.replace: expected a boolean'),
  ]),
  'presets.import': (p) => shape(p, 'params', ['text'], [], (v) => presetText(v.text, 'params.text')),
  'presets.export': (p) => shape(p, 'params', ['id', 'scope'], [], (v) => checkScopeAndPath(v, 'params')),
};

export const presetResultCheckers: { [M in PresetMethodName]: (r: unknown) => Problems } = {
  'presets.list': (r) => shape(r, 'result', ['presets', 'problems', 'notes'], [], (v) => [
    ...checkList(v.presets, 'result.presets', checkSummary),
    ...strList(v.problems, 'result.problems'), ...strList(v.notes, 'result.notes'),
  ]),
  'presets.get': (r) => shape(r, 'result', ['id', 'scope', 'doc'], ['path'], checkGetResult),
  'presets.expand': (r) => shape(r, 'result', ['calls', 'problems'], [], (v) => [
    ...(v.calls === null ? [] : checkList(v.calls, 'result.calls', checkLoweredCall)),
    ...strList(v.problems, 'result.problems'),
  ]),
  'presets.save': checkWriteResult,
  'presets.import': checkWriteResult,
  'presets.export': (r) => shape(r, 'result', ['text', 'filename'], [], (v) => [
    ...presetText(v.text, 'result.text'),
    ...want(isStr(v.filename) && v.filename.endsWith('.sagepreset') && presetId(v.filename.slice(0, -'.sagepreset'.length)), 'result.filename: expected <id>.sagepreset'),
  ]),
};
