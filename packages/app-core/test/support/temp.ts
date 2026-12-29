import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll } from 'vitest';

const made: string[] = [];
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

/** A fresh temp directory, removed after the test file. */
export function tempDir(prefix = 'app-core-'): string {
  const d = mkdtempSync(join(tmpdir(), prefix));
  made.push(d);
  return d;
}

/** Writes `text` to `path`, creating parent folders. */
export function write(path: string, text = ''): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

/** A small sage-talk/1 folder (talk.json and one scene). */
export function beatTalk(dir: string): string {
  write(join(dir, 'talk.json'), '{"format": "sage-talk/1", "title": "T"}');
  write(join(dir, 'scenes/title.html'), '<div></div>');
  return dir;
}
