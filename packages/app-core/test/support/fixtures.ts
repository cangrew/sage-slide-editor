// The shared tests/rpc fixtures (PLAN 12.5), read the way RPCFixtureTests.swift reads them.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
export const rpcDir = join(repoRoot, 'tests/rpc');

export type FixtureKind = 'request' | 'response' | 'notification' | 'error';
const KINDS: readonly string[] = ['request', 'response', 'notification', 'error'];

/** The .json fixture names in `dir` (not recursive), sorted. */
export function fixtureNames(dir = rpcDir): string[] {
  return readdirSync(dir).filter((n) => n.endsWith('.json')).sort();
}

/** `talk.open.response.legacy.json` -> {method: 'talk.open', kind: 'response'}; `error.x.json` -> {method: '', kind: 'error'}. */
export function parseFixtureName(name: string): { method: string; kind: FixtureKind } | undefined {
  const tokens = name.replace(/\.json$/, '').split('.');
  const k = tokens.findIndex((t) => KINDS.includes(t));
  if (k === -1) return undefined;
  return { method: tokens.slice(0, k).join('.'), kind: tokens[k] as FixtureKind };
}

export function fixtureText(name: string, dir = rpcDir): string {
  return readFileSync(join(dir, name), 'utf8');
}

export function fixtureJSON(name: string, dir = rpcDir): unknown {
  return JSON.parse(fixtureText(name, dir));
}
