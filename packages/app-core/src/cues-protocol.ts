// The Motion section of the sidecar protocol (Direct Building E2; packages/sidecar/src/protocol.ts,
// docs/rpc.md "Motion"): talk.cues, the JS and build motion rows of a beat or element that feed
// the Animation pane, Timing locks and Claude. No Swift client. Fixtures: tests/rpc/motion/.

import { z } from 'zod';
import type * as W from '../../sidecar/src/protocol.ts';
import type { SidecarClient } from './sidecar-client.ts';

export type CuesParams = W.CuesParams;
export type Cue = W.Cue;
export type CueLoc = W.CueLoc;
export type CuesResult = W.CuesResult;

export const Method = { cues: 'talk.cues' } as const satisfies Record<string, W.MotionMethodName>;

const str = z.string();
const opt = <T extends z.ZodType>(t: T) => t.exactOptional();
const count = z.number().int().nonnegative();
const position = z.number().int().positive();
const numOrNull = z.number().nullable();

const cueLocSchema = z.object({ file: str, line: position, col: position }) satisfies z.ZodType<CueLoc>;

const cueKeySchema = z.object({
  method: str, sel: str.nullable(), nth: count, text: str,
}) satisfies z.ZodType<NonNullable<Cue['key']>>;

const rangeSchema = z.tuple([count, count]).refine(([a, b]) => a <= b, 'range start after end');

export const cueSchema = z.object({
  beat: str,
  origin: z.enum(['js', 'build']),
  build: opt(count),
  method: str,
  sel: str.nullable(),
  key: opt(cueKeySchema),
  file: opt(str),
  range: opt(rangeSchema),
  count, calls: count,
  start: numOrNull, end: numOrNull,
  targets: z.array(str),
  loc: opt(cueLocSchema), beatLoc: opt(cueLocSchema),
  lock: z.enum(['loop', 'conditional', 'helper', 'absolute', 'computed', 'unparsed']).nullable(),
  editable: z.array(str),
  opts: z.record(str, z.union([z.number(), str, z.boolean(), z.null()])),
  t: numOrNull, dur: numOrNull,
  opacity: z.boolean(),
}) satisfies z.ZodType<Cue>;

/** The per-origin rules of checkCueRow in the sidecar: JS rows point into source, build rows into a step. */
function cueRowProblem(c: z.infer<typeof cueSchema>): string | undefined {
  const hasSource = [c.key, c.file, c.range].map((v) => v !== undefined);
  if (c.origin === 'js') {
    if (hasSource.includes(false)) return 'JS rows need key, file and range';
    return c.build === undefined ? undefined : 'only build rows carry a step index';
  }
  if (c.build === undefined) return 'build rows need a step index';
  return hasSource.includes(true) ? 'build rows carry no key, file or range' : undefined;
}

export const cuesParamsSchema = z.object({ ref: opt(str), target: opt(str) }) satisfies z.ZodType<CuesParams>;

export const cuesResultSchema = z.object({
  cues: z.array(cueSchema),
  digests: z.record(str, z.string().regex(/^[0-9a-f]{64}$/, 'expected a sha256 hex digest')),
}).superRefine((r, ctx) => {
  r.cues.forEach((c, i) => {
    const problem = cueRowProblem(c);
    if (problem !== undefined) ctx.addIssue({ code: 'custom', path: ['cues', i], message: problem });
    // Every file a row points into needs a digest, so a later edit can tell the rows are stale.
    if (c.file !== undefined && !Object.hasOwn(r.digests, c.file)) {
      ctx.addIssue({ code: 'custom', path: ['cues', i, 'file'], message: `no digest for '${c.file}'` });
    }
  });
}) satisfies z.ZodType<CuesResult>;

// Client call

type CuesClient = Pick<SidecarClient, 'call'>;

/** The motion rows of one beat (`ref`) or one element (`target`), or of the whole talk. */
export function cues(client: CuesClient, params: CuesParams = {}): Promise<CuesResult> {
  return client.call(Method.cues, cuesResultSchema, params);
}
