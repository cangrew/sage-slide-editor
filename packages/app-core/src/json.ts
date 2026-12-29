// JSON values and typed decoding. The Swift app decodes wire payloads through Codable structs;
// here a zod schema plays that part: it checks the shape, keeps the fields it knows, and drops the
// rest, so a decode followed by an encode shows a field renamed or added on either side.

import { z } from 'zod';

export type JSONValue = null | boolean | number | string | JSONValue[] | { [key: string]: JSONValue };
export type JSONObject = { [key: string]: JSONValue };

export const jsonValue: z.ZodType<JSONValue> = z.lazy(() =>
  z.union([z.null(), z.boolean(), z.number(), z.string(), z.array(jsonValue), z.record(z.string(), jsonValue)]),
);

export class DecodeError extends Error {
  readonly what: string;
  readonly detail: string;
  constructor(what: string, detail: string) {
    super(`could not decode ${what}: ${detail}`);
    this.name = 'DecodeError';
    this.what = what;
    this.detail = detail;
  }
}

/** Parses `value` with `schema`, throwing a DecodeError that names `what`. */
export function decode<T>(schema: z.ZodType<T>, value: unknown, what = 'value'): T {
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  throw new DecodeError(what, z.prettifyError(r.error));
}

/** Like `decode`, but returns undefined instead of throwing. */
export function tryDecode<T>(schema: z.ZodType<T>, value: unknown): T | undefined {
  const r = schema.safeParse(value);
  return r.success ? r.data : undefined;
}

/** JSON with object keys sorted (Swift's `.sortedKeys`), so encodings compare byte for byte. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return v;
    const src = v as Record<string, unknown>;
    return Object.fromEntries(Object.keys(src).sort().map((k) => [k, src[k]]));
  });
}

/** Structural equality of two JSON values (key order ignored). */
export function jsonEqual(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b);
}

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
