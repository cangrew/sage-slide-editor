// Test helpers: small in-memory talks.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTalkFrom, memoryHost, type LoadedTalk } from '../src/load.ts';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const ISSTA = path.join(REPO, 'fixtures/issta26');

export interface MiniBeat { id: string; label?: string; notes?: string; hold?: number | undefined; backup?: boolean; dark?: boolean }
export interface MiniChapter { id: string; label?: string; scene?: string; motion?: string; dark?: boolean; private?: boolean; backup?: boolean; beats: MiniBeat[] }

/** A spine object with sensible defaults (labels, notes). */
export function spineOf(chapters: MiniChapter[], extra: Record<string, unknown> = {}) {
  return {
    format: 'sage-talk/1', title: 'Mini', ...extra,
    chapters: chapters.map((c) => ({
      label: c.id, ...c,
      beats: c.beats.map((b) => ({ label: b.id, notes: 'n', ...b })),
    })),
  };
}

/**
 * An in-memory talk. `files` maps paths to text; a `talk.json` object is serialized with
 * 2-space JSON. `assets` lists paths that exist but have no text.
 */
export function mini(spine: unknown, files: Record<string, string> = {}, assets: string[] = []): LoadedTalk {
  const all = { 'talk.json': typeof spine === 'string' ? spine : JSON.stringify(spine, null, 2), ...files };
  return loadTalkFrom(memoryHost(all, assets));
}

/** One chapter `c` with scene + motion, beats given as [id, motion body] pairs. */
export function oneChapter(beats: [string, string, Partial<MiniBeat>?][], scene: string, opts: { lib?: Record<string, string>; layers?: string } = {}): LoadedTalk {
  const motion = beats.map(([id, body]) => `Talk.beat('c.${id}', (B) => {\n${body}\n});`).join('\n\n') + '\n';
  const spine = spineOf([{ id: 'c', scene: 'scenes/c.html', motion: 'beats/c.js', beats: beats.map(([id, , b]) => ({ id, hold: 5, ...b })) }],
    { ...(opts.lib ? { lib: Object.keys(opts.lib) } : {}), ...(opts.layers !== undefined ? { layers: 'scenes/layers.html' } : {}) });
  return mini(spine, { 'scenes/c.html': scene, 'beats/c.js': motion, ...(opts.lib ?? {}), ...(opts.layers !== undefined ? { 'scenes/layers.html': opts.layers } : {}) });
}

/** The build steps withBuilds adds, per beat: effect steps and the built-in fly-in in all three start modes. */
export const ISSTA_BUILDS: Record<string, Record<string, unknown>[]> = {
  'line.title': [
    { sel: '#db-a', effect: 'in', t: 0.2 },
    { sel: '#db-b', preset: 'fly-in', start: 'after' },
    { sel: '#db-c', preset: 'fly-in', start: 'with', t: 0.1 },
  ],
  'line.fifteen': [{ sel: '#db-d', preset: 'fly-in', start: 'after' }, { sel: '#db-e', effect: 'show', start: 'after', t: 0.4 }],
  'line.built': [{ sel: '#db-f', effect: 'in', t: 0.3, dur: 0.5 }],
};
/** Targets of ISSTA_BUILDS with an inline opacity, which their entrances must end at. */
export const ISSTA_BUILD_OPACITY: Record<string, number> = { '#db-c': 0.5, '#db-f': 0.5 };

/**
 * Turn an issta26 copy at dir into a talk with builds: the db-* targets go into the line scene,
 * ISSTA_BUILDS into talk.json, the built beats lose their fixed holds, and a builds-only beat
 * line.built follows line.title.
 */
export function withBuilds(dir: string): void {
  const scene = path.join(dir, 'scenes/line.html');
  const targets = ['a', 'b', 'c', 'd', 'e', 'f']
    .map((k) => `<div id="db-${k}"${ISSTA_BUILD_OPACITY['#db-' + k] ? ` style="opacity:${ISSTA_BUILD_OPACITY['#db-' + k]}"` : ''}>${k}</div>`).join('');
  fs.writeFileSync(scene, fs.readFileSync(scene, 'utf8') + `<div id="db" style="position:absolute;left:0;top:0">${targets}</div>\n`);
  const file = path.join(dir, 'talk.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { chapters: { id: string; beats: Record<string, unknown>[] }[] };
  const built = (ch: string, b: Record<string, unknown>) => {
    const builds = ISSTA_BUILDS[`${ch}.${String(b.id)}`];
    if (!builds) return [b];
    const { hold: _h, ...rest } = b;
    return [{ ...rest, builds }];
  };
  const chapters = raw.chapters.map((c) => {
    if (c.id !== 'line') return c;
    const beats = c.beats.flatMap((b) => built(c.id, b));
    return { ...c, beats: [beats[0]!, { id: 'built', label: 'Built', notes: 'n', builds: ISSTA_BUILDS['line.built'] }, ...beats.slice(1)] };
  });
  fs.writeFileSync(file, JSON.stringify({ ...raw, chapters }, null, 2));
}
