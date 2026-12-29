// The publish and export section of the sidecar protocol (Phase 5; packages/sidecar/src/protocol.ts,
// docs/rpc.md "Publish and export"). Port of PublishProtocol.swift. Kept apart from
// sidecar-protocol so other protocol additions merge cleanly. Fixtures: tests/rpc/publish/*.json.

import { z } from 'zod';
import type * as W from '../../sidecar/src/protocol.ts';
import type { SidecarClient } from './sidecar-client.ts';
import { diagnostic } from './sidecar-protocol.ts';

export type PublishParams = W.PublishParams;
export type PublishResult = W.PublishResult;
export type ExportKind = W.ExportKind;
/** `'all'` or 1-based hold numbers. */
export type HoldSelection = NonNullable<W.ExportParams['holds']>;
export type ExportParams = W.ExportParams;
export type ExportResult = W.ExportResult;
export type ExportProgress = W.ExportProgressParams;
export type Site = W.SiteName;
export type FileStatus = W.SiteFileStatus;
export type SiteFile = W.SiteFile;
export type StageParams = W.SiteStageParams;
export type StageResult = W.SiteStageResult;
export type CommitParams = W.SiteCommitParams;
export type CommitResult = W.SiteCommitResult;
/** URLs to encode; each one given becomes assets/qr-<name>.svg. */
export type QRParams = W.QrParams;
export type QRResult = W.QrResult;

export const Method = {
  publish: 'talk.publish',
  export: 'talk.export',
  stage: 'site.stage',
  commit: 'site.commit',
  qr: 'talk.qr',
} as const;
export const ALL_METHODS: readonly string[] = Object.values(Method);

export const Notification = { exportProgress: 'talk.exportProgress' } as const;

export const ErrorCode = {
  publishFailed: -32020,
  notPublished: -32021,
  siteFailed: -32022,
} as const;
export const ALL_ERROR_CODES: readonly number[] = Object.values(ErrorCode);

export const EXPORT_KINDS: readonly ExportKind[] = ['png', 'pdf'];
export const SITES: readonly Site[] = ['personal', 'lab'];

/** The title the Publish sheet shows for a site. */
export const siteTitle = (site: Site): string => (site === 'personal' ? 'Personal site' : 'Lab site');

const str = z.string();
const int = z.number().int();
const exportKind = z.enum(['png', 'pdf']);
const site = z.enum(['personal', 'lab']);

export const holdSelectionSchema = z.union([z.literal('all'), z.array(int)]) satisfies z.ZodType<HoldSelection>;

export const publishParamsSchema = z.object({ slug: str.exactOptional() }) satisfies z.ZodType<PublishParams>;

export const publishResultSchema = z.object({
  path: str, bytes: int, holds: int, duration: z.number(), warnings: z.array(diagnostic),
}) satisfies z.ZodType<PublishResult>;

export const exportParamsSchema = z.object({
  kind: exportKind, holds: holdSelectionSchema.exactOptional(), around: z.number().exactOptional(),
}) satisfies z.ZodType<ExportParams>;

export const exportResultSchema = z.object({
  kind: exportKind, dir: str, files: z.array(str), frames: int, width: int, height: int, ms: z.number(), errors: z.array(str),
}) satisfies z.ZodType<ExportResult>;

export const exportProgressSchema = z.object({ kind: exportKind, done: int, total: int }) satisfies z.ZodType<ExportProgress>;

export const stageParamsSchema = z.object({
  site, repo: str, slug: str, paperEntry: str.exactOptional(),
}) satisfies z.ZodType<StageParams>;

export const siteFileSchema = z.object({
  path: str, status: z.enum(['added', 'modified', 'unchanged']),
}) satisfies z.ZodType<SiteFile>;

export const stageResultSchema = z.object({
  site, repo: str, url: str, files: z.array(siteFileSchema), diff: str, notes: z.array(str),
}) satisfies z.ZodType<StageResult>;

export const commitParamsSchema = z.object({
  repo: str, paths: z.array(str), message: str,
}) satisfies z.ZodType<CommitParams>;

export const commitResultSchema = z.object({ commit: str, summary: str }) satisfies z.ZodType<CommitResult>;

export const qrParamsSchema = z.object({
  paper: str.exactOptional(), slides: str.exactOptional(), package: str.exactOptional(),
}) satisfies z.ZodType<QRParams>;

export const qrResultSchema = z.object({ files: z.array(str) }) satisfies z.ZodType<QRResult>;

/** The files a commit would include (everything staging looked at that is not unchanged). */
export const changedFiles = (r: StageResult): string[] => r.files.filter((f) => f.status !== 'unchanged').map((f) => f.path);

// Client calls (Swift: the SidecarClient: PublishService extension).

type PublishClient = Pick<SidecarClient, 'call'>;

const PUBLISH_TIMEOUT_MS = 120_000;
/** Rendering every hold of a long talk takes a while; progress arrives as talk.exportProgress. */
const EXPORT_TIMEOUT_MS = 900_000;
const SITE_TIMEOUT_MS = 60_000;

export function publishTalk(client: PublishClient, p: PublishParams = {}): Promise<PublishResult> {
  return client.call(Method.publish, publishResultSchema, p, { timeoutMs: PUBLISH_TIMEOUT_MS });
}
export function exportTalk(client: PublishClient, p: ExportParams): Promise<ExportResult> {
  return client.call(Method.export, exportResultSchema, p, { timeoutMs: EXPORT_TIMEOUT_MS });
}
export function stageSite(client: PublishClient, p: StageParams): Promise<StageResult> {
  return client.call(Method.stage, stageResultSchema, p, { timeoutMs: SITE_TIMEOUT_MS });
}
export function commitSite(client: PublishClient, p: CommitParams): Promise<CommitResult> {
  return client.call(Method.commit, commitResultSchema, p, { timeoutMs: SITE_TIMEOUT_MS });
}
export function qrCodes(client: PublishClient, p: QRParams): Promise<QRResult> {
  return client.call(Method.qr, qrResultSchema, p);
}

/** What publishes, exports and stages: the sidecar client, or a fake in tests. */
export interface PublishService {
  publish(p: PublishParams): Promise<PublishResult>;
  export(p: ExportParams): Promise<ExportResult>;
  stage(p: StageParams): Promise<StageResult>;
  commit(p: CommitParams): Promise<CommitResult>;
  qrCodes(p: QRParams): Promise<QRResult>;
}

export function sidecarPublishService(client: PublishClient): PublishService {
  return {
    publish: (p) => publishTalk(client, p),
    export: (p) => exportTalk(client, p),
    stage: (p) => stageSite(client, p),
    commit: (p) => commitSite(client, p),
    qrCodes: (p) => qrCodes(client, p),
  };
}
