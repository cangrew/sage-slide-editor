// Reading the spine from disk (SpineSnapshot.load in Inspector.swift). Kept apart from
// inspector.ts because the Linux renderer imports that module, and it must not pull in Node APIs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SpineSnapshot } from './inspector.ts';

/** The talk's spine, or undefined when talk.json is missing or malformed. */
export function loadSpine(talkRoot: string): SpineSnapshot | undefined {
  try { return SpineSnapshot.parse(readFileSync(join(talkRoot, 'talk.json'), 'utf8')); } catch { return undefined; }
}
