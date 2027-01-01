// Typed protocol payloads for the core methods (mirror packages/sidecar/src/protocol.ts; the
// Swift side is the SidecarProtocol enum in SidecarClient.swift). Types come from the sidecar's
// own protocol module; the schemas here decode what arrives, the way Codable does in Swift.

import { z } from 'zod';
import type * as W from '../../sidecar/src/protocol.ts';

export type { W as Wire };
export type WireHold = W.Hold;
export type Diagnostic = W.Diagnostic;
export type OpenParams = W.OpenParams;
export type OpenResult = W.OpenResult;
export type BuildResult = W.BuildResult;
export type LayoutResult = W.LayoutResult;
export type PingResult = W.PingResult;
export type WatchParams = W.WatchParams;
export type WatchResult = W.WatchResult;
export type ChangedParams = W.ChangedParams;
export type BuiltParams = W.BuiltParams;
export type TalkKind = W.TalkKind;
export type Severity = W.Severity;
export type ChangeSource = W.ChangeSource;
export type BuildTrigger = W.BuildTrigger;

export const PROTOCOL_VERSION = 1;

export const Method = {
  ping: 'app.ping',
  shutdown: 'app.shutdown',
  open: 'talk.open',
  close: 'talk.close',
  build: 'talk.build',
  layout: 'talk.layout',
  watch: 'talk.watch',
  edit: 'talk.edit',
  revert: 'talk.revert',
} as const;

export const Notification = {
  changed: 'talk.changed',
  built: 'talk.built',
} as const;

export const ErrorCode = {
  parseError: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internalError: -32603,
  notATalk: -32000,
  noTalkOpen: -32001,
  unsupportedForKind: -32002,
  shuttingDown: -32003,
  timeout: -32004,
  editFailed: -32010,
  editConflict: -32011,
} as const;

const severity = z.enum(['error', 'warning', 'info']);

export const diagnostic = z.object({
  severity,
  code: z.string(),
  message: z.string(),
  file: z.string().exactOptional(),
  beat: z.string().exactOptional(),
}) satisfies z.ZodType<Diagnostic>;

export const wireHold = z.object({
  index: z.number().int(),
  at: z.number(),
  label: z.string(),
  backup: z.boolean(),
  beat: z.string(),
  chapter: z.string(),
  auto: z.boolean(),
}) satisfies z.ZodType<WireHold>;

export const buildResult = z.object({
  ok: z.boolean(),
  diagnostics: z.array(diagnostic),
  ms: z.number(),
}) satisfies z.ZodType<BuildResult>;

export const schemas = {
  empty: z.object({}).strict() as z.ZodType<Record<string, never>>,
  diagnostic,
  wireHold,
  buildResult,
  openParams: z.object({ path: z.string(), watch: z.boolean().exactOptional() }) satisfies z.ZodType<OpenParams>,
  watchParams: z.object({ enabled: z.boolean() }) satisfies z.ZodType<WatchParams>,
  openResult: z.object({
    kind: z.enum(['beatFormat', 'legacy']),
    root: z.string(),
    filmURL: z.string(),
    holds: z.array(wireHold).exactOptional(),
    build: buildResult.exactOptional(),
  }) satisfies z.ZodType<OpenResult>,
  layoutResult: z.object({
    holds: z.array(wireHold),
    duration: z.number(),
    diagnostics: z.array(diagnostic),
  }) satisfies z.ZodType<LayoutResult>,
  pingResult: z.object({
    pong: z.literal(true),
    protocol: z.literal(PROTOCOL_VERSION),
    version: z.string(),
    pid: z.number().int(),
  }) satisfies z.ZodType<PingResult>,
  watchResult: z.object({ watching: z.boolean() }) satisfies z.ZodType<WatchResult>,
  changedParams: z.object({
    paths: z.array(z.string()),
    source: z.enum(['app', 'external', 'claude']),
    rebasable: z.array(z.string()).exactOptional(),
  }) satisfies z.ZodType<ChangedParams>,
  builtParams: z.object({
    ok: z.boolean(),
    diagnostics: z.array(diagnostic),
    ms: z.number(),
    trigger: z.enum(['open', 'request', 'change', 'edit']),
    holds: z.array(wireHold).exactOptional(),
  }) satisfies z.ZodType<BuiltParams>,
};
