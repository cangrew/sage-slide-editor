// The Claude section of the sidecar protocol (Phase 4; packages/sidecar/src/protocol.ts,
// docs/rpc.md "Claude"). Port of ClaudeProtocol.swift, plus the routing of the sidecar's
// app.ask / app.state / app.goto requests (Swift: TalkWindowModel.answerAppRequest). Kept apart
// from sidecar-protocol.ts so other protocol additions merge cleanly. Fixtures:
// tests/rpc/claude/*.json, checked by claude-protocol.test.ts.

import { z } from 'zod';
import type * as W from '../../sidecar/src/protocol.ts';
import { DecodeError, decode, type JSONValue } from './json.ts';
import { inverseSchema } from './edit-protocol.ts';
import { ErrorCode, schemas as core } from './sidecar-protocol.ts';
import { SidecarError, rpcFault, type RequestHandler, type SidecarClient } from './sidecar-client.ts';

export const ClaudeMethod = {
  send: 'claude.send',
  interrupt: 'claude.interrupt',
  reset: 'claude.reset',
} as const;

export const ClaudeNotification = {
  status: 'claude.status',
  delta: 'claude.delta',
  tool: 'claude.tool',
  result: 'claude.result',
  turn: 'claude.turn',
} as const;

/** Requests the sidecar sends to the app. */
export const AppRequest = {
  ask: 'app.ask',
  state: 'app.state',
  goto: 'app.goto',
} as const;

export type SendParams = W.ClaudeSendParams;
export type SendContext = W.ClaudeSendContext;
export type SendResult = W.ClaudeSendResult;
export type InterruptResult = W.ClaudeInterruptResult;
export type ClaudeState = W.ClaudeState;
export type StatusParams = W.ClaudeStatusParams;
export type DeltaParams = W.ClaudeDeltaParams;
export type ToolStatus = W.ClaudeToolStatus;
export type ToolParams = W.ClaudeToolParams;
export type Usage = W.ClaudeUsage;
export type ErrorKind = W.ClaudeErrorKind;
export type ResultParams = W.ClaudeResultParams;
export type TurnElement = W.ClaudeTurnElement;
export type TurnExcludedReason = W.ClaudeTurnExcludedReason;
export type TurnParams = W.ClaudeTurnParams;
export type AskParams = W.AskParams;
export type AskDecision = W.AskDecision;
export type AskResult = W.AskResult;
export type StateResult = W.AppStateResult;
export type SelectedObject = W.SelectedObject;
export type GotoParams = W.AppGotoParams;
export type GotoResult = W.AppGotoResult;

/** Reasoning effort (the Agent SDK's `effort` option; the pane's footer control). */
export type Effort = W.ClaudeEffort;
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/** The most element ids a claude.send context carries (the sidecar's checker refuses more). */
export const MAX_CONTEXT_SELECTION = 64;
/** An element id the sidecar accepts in a context selection: no whitespace and no `>`. */
export const CONTEXT_ID_RE = /^[^\s>]+$/;
const EFFORT_LABELS: Record<Effort, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };
export const effortLabel = (e: Effort): string => EFFORT_LABELS[e];

/** The models the pane's menu offers (claude.send `model`), most capable first. */
export type Model = (typeof W.CLAUDE_MODELS)[number];
export const MODELS: readonly Model[] = ['claude-fable-5-1', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
/** The sidecar's default. */
export const STANDARD_MODEL: Model = 'claude-opus-5-5';
const MODEL_INFO: Record<Model, { label: string; detail: string }> = {
  'claude-fable-5-1': { label: 'Fable 5.1', detail: 'Most capable, highest cost' },
  'claude-opus-5-5': { label: 'Opus 5.5', detail: 'Strong and balanced (default)' },
  'claude-sonnet-5-5': { label: 'Sonnet 5.5', detail: 'Faster, lower cost' },
  'claude-haiku-5-5': { label: 'Haiku 5.5', detail: 'Fastest, lowest cost' },
};
export const modelLabel = (m: Model): string => MODEL_INFO[m].label;
export const modelDetail = (m: Model): string => MODEL_INFO[m].detail;
export const isModel = (s: unknown): s is Model => typeof s === 'string' && (MODELS as readonly string[]).includes(s);

const str = z.string();
const num = z.number();
const int = z.number().int();
const effort = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);

const usage = z.object({
  inputTokens: int,
  outputTokens: int,
  cacheReadTokens: int,
  cacheCreationTokens: int,
  contextTokens: int,
}) satisfies z.ZodType<Usage>;

const resultParams = z.object({
  cost: num,
  totalCost: num,
  usage,
  sessionId: str,
  durationMs: num,
  turns: int,
  error: z.object({
    kind: z.enum(['budget', 'max_turns', 'execution', 'interrupted', 'process']),
    message: str,
  }).exactOptional(),
}) satisfies z.ZodType<ResultParams>;

/** Mirrors protocol.ts SELECTED_TEXT_MAX. */
export const SELECTED_TEXT_MAX = 200;

const selectedObject = z.object({
  id: str,
  tag: str,
  scene: str,
  root: str,
  box: z.object({ x: num, y: num, w: num.nonnegative(), h: num.nonnegative() }),
  text: str.max(SELECTED_TEXT_MAX).exactOptional(),
  made: str.exactOptional(),
  builds: z.array(z.object({ beat: str, index: int.nonnegative() })).exactOptional(),
}) satisfies z.ZodType<SelectedObject>;

const turnParams = z.object({
  turn: int,
  files: z.array(str),
  beats: z.array(str),
  elements: z.array(z.object({ id: str, beat: str.exactOptional(), made: str.exactOptional() })),
  excluded: z.array(z.object({
    file: str,
    reason: z.enum(['mixed', 'created', 'tooLarge', 'binary', 'external', 'deleted']),
  })).exactOptional(),
  inverse: inverseSchema,
}) satisfies z.ZodType<TurnParams>;

export const schemas = {
  sendParams: z.object({
    text: str,
    attachments: z.array(str).exactOptional(),
    effort: effort.exactOptional(),
    model: str.exactOptional(),
    context: z.object({
      selection: z.array(str.regex(CONTEXT_ID_RE)).max(MAX_CONTEXT_SELECTION),
      beat: str.exactOptional(),
      hold: int.exactOptional(),
      label: str.exactOptional(),
      topic: str.exactOptional(),
    }).exactOptional(),
  }) satisfies z.ZodType<SendParams>,
  sendResult: z.object({ turn: int }) satisfies z.ZodType<SendResult>,
  interruptResult: z.object({ interrupted: z.boolean() }) satisfies z.ZodType<InterruptResult>,
  statusParams: z.object({
    state: z.enum(['idle', 'starting', 'running', 'error']),
    sessionId: str.exactOptional(),
    model: str.exactOptional(),
    message: str.exactOptional(),
    skillLoaded: z.boolean().exactOptional(),
  }) satisfies z.ZodType<StatusParams>,
  deltaParams: z.object({ text: str }) satisfies z.ZodType<DeltaParams>,
  toolParams: z.object({
    id: str,
    name: str,
    summary: str,
    status: z.enum(['running', 'done', 'error', 'denied']),
    detail: str.exactOptional(),
    path: str.exactOptional(),
    beat: str.exactOptional(),
  }) satisfies z.ZodType<ToolParams>,
  usage,
  resultParams,
  turnParams,
  askParams: z.object({
    tool: str,
    title: str,
    summary: str,
    path: str.exactOptional(),
    reason: str,
    scope: str,
  }) satisfies z.ZodType<AskParams>,
  askResult: z.object({ decision: z.enum(['allow', 'allowTalk', 'deny']) }) satisfies z.ZodType<AskResult>,
  stateResult: z.object({
    t: num,
    playing: z.boolean(),
    hold: int.exactOptional(),
    beat: str.exactOptional(),
    label: str.exactOptional(),
    selection: z.array(str),
    selected: z.array(selectedObject).exactOptional(),
    selectedHold: int.positive().exactOptional(),
    pinned: z.boolean(),
  }) satisfies z.ZodType<StateResult>,
  gotoParams: z.object({ t: num, beat: str.exactOptional() }) satisfies z.ZodType<GotoParams>,
  gotoResult: z.object({ t: num }) satisfies z.ZodType<GotoResult>,
  empty: core.empty,
};

// Client calls (Swift: the SidecarClient extension in ClaudeProtocol.swift).

export function claudeSend(client: SidecarClient, params: SendParams): Promise<SendResult> {
  return client.call(ClaudeMethod.send, schemas.sendResult, params);
}

export function claudeInterrupt(client: SidecarClient): Promise<InterruptResult> {
  return client.call(ClaudeMethod.interrupt, schemas.interruptResult);
}

export async function claudeReset(client: SidecarClient): Promise<void> {
  await client.call(ClaudeMethod.reset, schemas.empty);
}

// Sidecar-to-app requests.

/** What the window answers app.ask, app.state and app.goto with (the chat, the canvas). */
export interface AppRequestTarget {
  /** Shows the permission card and waits for the user's answer. */
  ask(params: AskParams): Promise<AskDecision>;
  /** Where the canvas is and what is selected. */
  state(): StateResult;
  /** Moves the canvas (unless pinned) and says where it is now. */
  goto(params: GotoParams): Promise<GotoResult>;
}

function decodeParams<T>(schema: z.ZodType<T>, params: JSONValue | undefined, method: string): T {
  try {
    return decode(schema, params ?? {}, method);
  } catch (e) {
    const detail = e instanceof DecodeError ? e.detail : String(e);
    throw rpcFault(ErrorCode.invalidParams, `${method}: ${detail}`);
  }
}

/**
 * The RequestHandler for the sidecar's requests: unknown method replies -32601, params that do
 * not decode -32602, any other failure -32603 (the reply is produced by the thrown rpcFault).
 */
export function createAppRequestHandler(target: AppRequestTarget): RequestHandler {
  const answer = async (method: string, params: JSONValue | undefined): Promise<JSONValue> => {
    switch (method) {
      case AppRequest.ask: {
        const decision = await target.ask(decodeParams(schemas.askParams, params, method));
        return decode(schemas.askResult, { decision }, `${method} result`);
      }
      case AppRequest.state:
        return decode(schemas.stateResult, target.state(), `${method} result`);
      case AppRequest.goto:
        return decode(schemas.gotoResult, await target.goto(decodeParams(schemas.gotoParams, params, method)), `${method} result`);
      default:
        throw rpcFault(ErrorCode.methodNotFound, `the app does not handle ${method}`);
    }
  };
  return async (method, params) => {
    try {
      return await answer(method, params);
    } catch (e) {
      if (e instanceof SidecarError && e.rpcError) throw e;
      throw rpcFault(ErrorCode.internalError, String(e));
    }
  };
}
