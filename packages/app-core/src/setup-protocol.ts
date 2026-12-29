// The Setup section of the sidecar protocol (Phase 6; packages/sidecar/src/protocol.ts,
// docs/rpc.md "Setup"): the onboarding sheet's checks and the render browser download.
// Port of SetupProtocol.swift. Fixtures: tests/rpc/setup/*.json.

import { z } from 'zod';
import type * as W from '../../sidecar/src/protocol.ts';
import type { SidecarClient } from './sidecar-client.ts';

export type Mode = W.RuntimeModeName;
export type AuthState = W.AuthState;
export type BrowserState = W.BrowserStateName;
export type AuthStatus = W.AuthStatus;
export type BrowserStatus = W.BrowserStatus;
export type CheckParams = W.SetupCheckParams;
export type CheckResult = W.SetupCheckResult;
export type InstallResult = W.SetupInstallResult;
export type ProgressParams = W.SetupProgressParams;

export const Method = { check: 'setup.check', installBrowser: 'setup.installBrowser' } as const;
export const Notification = { progress: 'setup.progress' } as const;

/** A progress report for the browser download (Swift's `task` defaults to "browser"). */
export const progressParams = (fraction: number, message: string): ProgressParams => ({ task: 'browser', fraction, message });

const str = z.string();

export const authStatusSchema = z.object({
  state: z.enum(['login', 'apiKey', 'external', 'none', 'unknown']),
  account: str.exactOptional(), organization: str.exactOptional(), plan: str.exactOptional(),
  source: str.exactOptional(), provider: str.exactOptional(), message: str.exactOptional(),
}) satisfies z.ZodType<AuthStatus>;

export const browserStatusSchema = z.object({
  state: z.enum(['chrome', 'installed', 'missing']), path: str.exactOptional(), canInstall: z.boolean(),
}) satisfies z.ZodType<BrowserStatus>;

export const checkParamsSchema = z.object({ auth: z.boolean().exactOptional() }) satisfies z.ZodType<CheckParams>;

export const checkResultSchema = z.object({
  mode: z.enum(['bundled', 'development']),
  version: str, node: str, nodePath: str,
  problems: z.array(str),
  claudeBinary: str.exactOptional(),
  talkc: str,
  browser: browserStatusSchema,
  auth: authStatusSchema.exactOptional(),
}) satisfies z.ZodType<CheckResult>;

export const installResultSchema = z.object({
  ok: z.boolean(), message: str.exactOptional(), browser: browserStatusSchema,
}) satisfies z.ZodType<InstallResult>;

export const progressParamsSchema = z.object({
  task: z.literal('browser'), fraction: z.number(), message: str,
}) satisfies z.ZodType<ProgressParams>;

// Client calls (Swift: the SidecarClient extension in SetupProtocol.swift).

type SetupClient = Pick<SidecarClient, 'call'>;
const CHECK_TIMEOUT_MS = 60_000;
/** A download of about 100 MB; progress arrives as setup.progress. */
const INSTALL_TIMEOUT_MS = 1_800_000;

/** setup.check. With `auth` the sidecar asks the Claude CLI for the account (never a model call). */
export function setupCheck(client: SetupClient, auth: boolean): Promise<CheckResult> {
  return client.call(Method.check, checkResultSchema, { auth }, { timeoutMs: CHECK_TIMEOUT_MS });
}

export function installBrowser(client: SetupClient): Promise<InstallResult> {
  return client.call(Method.installBrowser, installResultSchema, undefined, { timeoutMs: INSTALL_TIMEOUT_MS });
}
