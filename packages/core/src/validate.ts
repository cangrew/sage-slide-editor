// validate.ts — talk diagnostics with stable codes. Every code below has a positive and a
// negative test in test/validate.test.ts.
//
// From load.ts / schema.ts:
//   json-syntax (error)            talk.json is not JSON
//   file-missing (error)           talk.json or a file it names does not exist
//   schema-invalid (error)         talk.json fails the sage-talk/1 schema
//   schema-unknown-key (warning)   a key the schema does not know
//   schema-ignored (warning)       talk.json content the schema drops (a non-object presets member, a reserved preset name)
// From record.ts:
//   record-script-failed (warning) a lib/motion script could not run headless
//   record-beat-failed (warning)   a beat function threw while recording
//   beat-registered-twice (warning)
// Here:
//   script-syntax (error)          a lib/motion file does not parse (would blank the film)
//   duplicate-chapter-id (error), duplicate-beat-id (error)
//   duplicate-element-id (error)   the same id twice across layers and scenes
//   selector-no-match (warning)    a motion call whose selector matches no element; for a
//                                  talk.json build step it points at the step (stepAt)
//   build-step-invalid (error)     a build step checkBuildStep rejects (both or neither of effect
//                                  and preset, an unknown effect, a bad start, t, dur, ease...),
//                                  at the step in talk.json; the step is skipped
//   build-step-unknown-key (warning)  a build step key no step or its effect reads
//   preset-invalid (error)         a talk preset (spine presets member) that fails sage-preset/1,
//                                  at presets.<id>; the preset is left out of the catalog. Also a
//                                  valid one whose defaults do not expand (its steps then skip
//                                  preset-param-invalid unless their own params or dur fix it)
//   preset-shadows-builtin (info)  a talk preset whose id is also a built-in's, at presets.<id>
//   preset-unknown (error)         a preset step naming no built-in or valid talk preset, at the
//                                  step; the step is skipped
//   preset-param-invalid (error/warning)  a preset step's params or dur the preset rejects, at the
//                                  step: an error when the step is skipped, a warning when the
//                                  preset fell back to its defaults
//   asset-missing (error)          a scene/theme reference to a file that does not exist
//   asset-not-in-build (warning)   a reference outside assets/ (the build copies assets/ only)
//   notes-missing (warning)
//   hold-before-motion-end (warning)  explicit hold earlier than the beat's own motion end
//   ghost-entrance (error)         an entrance (in/show/words) in a beat that starts before
//                                  the beat's start, i.e. before the previous hold, so the
//                                  next beat's element is already (partly) visible at that hold
//   first-owner-opacity (warning)  the first opacity animation on an element is a one-keyframe
//                                  animation while a later one has a from-keyframe: the later one
//                                  no longer fills backwards (registration order is semantic,
//                                  re-checked after every reorder)
//   escape-hatch (info)            use of B.at or B.T
//   beat-no-motion (info)          a spine beat with no Talk.beat registration and no build
//                                  step that ran
//   beat-not-in-spine (warning)    a Talk.beat registration the spine does not list
// In talk-render.ts (`talkc validate --render`, needs Chromium; tests in test/talk-render.test.ts):
//   ghost-visible (error)          a data-a element visible at a hold that no beat has brought in
//   render-page-error (error)      the compiled film threw in the browser
import { parse as parseJs } from 'acorn';
import { checkBuildStep } from './builds.ts';
import { BUILTIN_PRESETS, expandPreset, lowerPresetStep, presetCatalog, type PresetCatalog } from './presets/index.ts';
import { diag, type Diagnostic } from './diagnostics.ts';
import { assetRefs, cssUrls, isLocalRef, sceneElements } from './html.ts';
import { offsetOf } from './jsonast.ts';
import { layoutChapters } from './layout.ts';
import { SPINE_FILE, type LoadedTalk, type SourceFile } from './load.ts';
import { recordTalk, type CallLoc, type Recording } from './record.ts';
import type { TalkSpine } from './schema.ts';
import path from 'node:path';

const EPS = 1e-6;

export interface ValidateOptions {
  /** Validate the public cut (private chapters dropped, public block added). */
  public?: boolean;
}

/** Run the recorder (unless given) and every check; returns all diagnostics, sorted. */
export function validateTalk(talk: LoadedTalk, rec?: Recording, opts: ValidateOptions = {}): Diagnostic[] {
  const D: Diagnostic[] = [...talk.diagnostics];
  const spine = talk.spine;
  if (!spine || !talk.spineFile || !talk.ast) return sortDiagnostics(D);
  const sp = { file: SPINE_FILE, text: talk.spineFile.text };
  const at = (p: (string | number)[]) => ({ ...sp, offset: offsetOf(talk.ast!, p) });
  const callAt = (l: CallLoc | undefined) => (l ? { file: l.file, line: l.line, col: l.col } : {});

  // ---- scripts parse ----
  const scripts: SourceFile[] = [...talk.lib];
  for (const c of [...talk.chapters, ...(talk.publicChapter ? [talk.publicChapter] : [])]) if (c.motion && !scripts.some((s) => s.path === c.motion!.path)) scripts.push(c.motion);
  for (const s of scripts) {
    try { parseJs(s.text, { ecmaVersion: 'latest', sourceType: 'script', locations: true }); } catch (e) {
      const loc = (e as { loc?: { line: number; column: number } }).loc;
      D.push(diag('script-syntax', 'error', `syntax error: ${(e as Error).message}`, { file: s.path, line: loc?.line, col: loc ? loc.column + 1 : undefined }));
    }
  }

  // ---- ids in the spine ----
  const beatPaths = new Map<string, (string | number)[]>();
  const chSeen = new Set<string>();
  spine.chapters.forEach((ch, ci) => {
    if (chSeen.has(ch.id)) D.push(diag('duplicate-chapter-id', 'error', `chapter id "${ch.id}" is used twice`, at(['chapters', ci, 'id'])));
    chSeen.add(ch.id);
    ch.beats.forEach((b, bi) => {
      const id = `${ch.id}.${b.id}`, p = ['chapters', ci, 'beats', bi];
      if (beatPaths.has(id)) D.push(diag('duplicate-beat-id', 'error', `beat id "${id}" is used twice`, { ...at([...p, 'id']), beat: id }));
      else beatPaths.set(id, p);
    });
  });
  if (spine.public) spine.public.beats.forEach((b, bi) => {
    const id = `${spine.public!.id ?? 'public'}.${b.id}`;
    if (beatPaths.has(id)) D.push(diag('duplicate-beat-id', 'error', `beat id "${id}" is used twice`, { ...at(['public', 'beats', bi, 'id']), beat: id }));
    else beatPaths.set(id, ['public', 'beats', bi]);
  });
  const beatAt = (id: string, key?: string) => ({ ...at([...(beatPaths.get(id) ?? []), ...(key ? [key] : [])]), beat: id });
  const buildAt = (id: string, i: number) => ({ ...stepAt(talk, beatPaths.get(id) ?? [], i), beat: id });

  // ---- talk presets (from the raw member, as record.ts builds its catalog) ----
  const rawPresets = (talk.raw as { presets?: unknown } | null)?.presets;
  const catalog = presetCatalog(rawPresets, BUILTIN_PRESETS).catalog;
  D.push(...talkPresetDiagnostics(rawPresets, (id) => at(['presets', id])));

  // ---- build steps (the schema keeps any step object; checkBuildStep says what is wrong) ----
  for (const { id, path: p, builds } of spineBeats(spine)) builds.forEach((step, i) => {
    const where = { ...stepAt(talk, p, i), beat: id };
    const { errors, warnings } = checkBuildStep(step);
    for (const e of errors) D.push(diag('build-step-invalid', 'error', `build step ${i} of ${id}: ${e}`, where));
    for (const w of warnings) D.push(diag('build-step-unknown-key', 'warning', `build step ${i} of ${id}: ${w}`, where));
    // A step checkBuildStep rejects is already reported and skipped; only a clean one is expanded.
    if (!errors.length) D.push(...presetStepDiagnostics(step, catalog, `build step ${i} of ${id}`, where));
  });

  // ---- element ids across layers + scenes; assets ----
  const htmlFiles: SourceFile[] = [];
  const addHtml = (f: SourceFile | null) => { if (f && !htmlFiles.some((h) => h.path === f.path)) htmlFiles.push(f); };
  addHtml(talk.layers); talk.chapters.forEach((c) => addHtml(c.scene)); addHtml(talk.publicChapter?.scene ?? null);
  const ids = new Map<string, string>();
  for (const f of htmlFiles) {
    for (const el of sceneElements(f.text)) {
      if (!el.id) continue;
      const first = ids.get(el.id);
      if (first !== undefined) D.push(diag('duplicate-element-id', 'error', `id "${el.id}" is already used in ${first}`, { file: f.path, text: f.text, offset: el.loc.attrs?.id?.startOffset ?? el.loc.startOffset }));
      else ids.set(el.id, f.path);
    }
    for (const r of assetRefs(f.text)) checkAsset(talk, r.ref, { file: f.path, text: f.text, offset: r.offset }, D);
  }
  if (talk.theme) for (const u of cssUrls(talk.theme.text)) checkAsset(talk, u, { file: talk.theme.path, text: talk.theme.text, offset: talk.theme.text.indexOf(u) }, D);

  // ---- spine content (notes are stripped from the public cut, so not required there) ----
  if (!opts.public) for (const ch of layoutChapters(spine, opts)) for (const b of ch.beats) {
    const id = `${ch.id}.${b.id}`;
    if (!b.notes?.trim()) D.push(diag('notes-missing', 'warning', `beat "${b.label}" has no speaker notes`, beatAt(id)));
  }

  // ---- motion (recorded) ----
  const r = rec ?? recordTalk(talk, opts);
  D.push(...r.diagnostics);
  const spineIds = new Set(r.beats.keys());
  for (const id of new Set(r.registered)) if (!spineIds.has(id) && !beatPaths.has(id)) D.push(diag('beat-not-in-spine', 'warning', `Talk.beat('${id}') is registered but the spine has no such beat`, { beat: id }));
  const owners = new Map<number, { kf: number; loc: CallLoc | undefined; beat: string; flagged: boolean }>();
  const noMatch = new Set<string>();
  for (const lb of r.layout.beats) {
    const b = r.beats.get(lb.id);
    if (!b) continue;
    if (!b.registered && b.builds === 0) D.push(diag('beat-no-motion', 'info', `beat "${lb.label}" has no Talk.beat('${lb.id}') registration (a pure hold)`, beatAt(lb.id)));
    if (!lb.auto && lb.hold < lb.lastEnd - EPS) D.push(diag('hold-before-motion-end', 'warning', `hold ${lb.hold} is before the beat's motion ends (${+lb.lastEnd.toFixed(3)})`, beatAt(lb.id, 'hold')));
    for (const e of b.escapes) D.push(diag('escape-hatch', 'info', `${e.what} used (absolute-time escape hatch)`, { ...callAt(e.loc), beat: lb.id }));
    for (const c of b.calls) {
      const loc = c.beatLoc ?? c.loc;
      if (c.sel !== undefined && c.n === 0) {
        // Build calls have no script frame: key them on the step and point at it in talk.json.
        const isBuild = c.origin === 'build';
        const key = isBuild ? `build:${lb.id}:${c.build}:${c.sel}` : `${loc?.file}:${loc?.line}:${loc?.col}:${c.sel}`;
        const where = isBuild ? buildAt(lb.id, c.build ?? 0) : { ...callAt(loc), beat: lb.id };
        if (!noMatch.has(key)) { noMatch.add(key); D.push(diag('selector-no-match', 'warning', `${c.method}('${c.sel}') matches no element`, where)); }
      }
      if (c.kind === 'entrance' && c.n && c.start < b.start - EPS) {
        D.push(diag('ghost-entrance', 'error', `${c.method}('${c.sel}') starts ${+(b.start - c.start).toFixed(3)} s before the beat starts, so it shows at the previous hold`, { ...callAt(loc), beat: lb.id }));
      }
      if (c.opacity && c.keyframes) for (const el of c.targets) {
        const o = owners.get(el);
        if (!o) { owners.set(el, { kf: c.keyframes, loc, beat: lb.id, flagged: false }); continue; }
        if (o.kf === 1 && c.keyframes > 1 && !o.flagged) {
          o.flagged = true;
          const name = r.elements[el]?.id ? `#${r.elements[el]!.id}` : (c.sel ?? 'element');
          D.push(diag('first-owner-opacity', 'warning', `the first opacity animation on ${name} has one keyframe, so the later ${c.method}() in ${lb.id} does not fill backwards`, { ...callAt(o.loc), beat: o.beat }));
        }
      }
    }
  }
  return sortDiagnostics(D);
}

/** Where build step i of the beat at beatPath sits in talk.json, for diagnostics about that step. */
export function stepAt(talk: LoadedTalk, beatPath: readonly (string | number)[], i: number): { file: string; text: string; offset: number } {
  return { file: SPINE_FILE, text: talk.spineFile?.text ?? '', offset: talk.ast ? offsetOf(talk.ast, [...beatPath, 'builds', i]) : 0 };
}

/** Every spine beat with builds, by its index path, including duplicates (each step is checked where it is). */
function spineBeats(spine: TalkSpine): { id: string; path: (string | number)[]; builds: Record<string, unknown>[] }[] {
  const chapters = spine.chapters.flatMap((ch, ci) => ch.beats.map((b, bi) => ({ id: `${ch.id}.${b.id}`, path: ['chapters', ci, 'beats', bi], builds: b.builds ?? [] })));
  const pub = spine.public?.beats.map((b, bi) => ({ id: `${spine.public!.id ?? 'public'}.${b.id}`, path: ['public', 'beats', bi], builds: b.builds ?? [] })) ?? [];
  return [...chapters, ...pub].filter((b) => b.builds.length);
}

type Where = { file: string; text: string; offset: number };

/**
 * preset-invalid and preset-shadows-builtin for each talk preset, at presets.<id>. A non-object
 * member and the reserved "__proto__" name are schema-ignored already (schema.ts), so skipped here.
 */
function talkPresetDiagnostics(raw: unknown, presetAt: (id: string) => Where): Diagnostic[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  return Object.entries(raw).filter(([id]) => id !== '__proto__').flatMap(([id, doc]) => {
    const { catalog, problems, notes } = presetCatalog({ [id]: doc }, BUILTIN_PRESETS);
    const entry = catalog.get(id);
    const defaults = entry?.scope === 'talk' ? expandPreset(entry.doc).problems.map((m) => `presets.${id}: ${m}`) : [];
    return [
      ...[...problems, ...defaults].map((m) => diag('preset-invalid', 'error', m, presetAt(id))),
      ...notes.map((m) => diag('preset-shadows-builtin', 'info', m, presetAt(id))),
    ];
  });
}

/** preset-unknown or preset-param-invalid for one checked preset step, at that step. */
function presetStepDiagnostics(step: Record<string, unknown>, catalog: PresetCatalog, label: string, where: Where & { beat: string }): Diagnostic[] {
  if (typeof step.preset !== 'string') return [];
  if (!catalog.has(step.preset)) return [diag('preset-unknown', 'error', `${label}: "${step.preset}" is not a known preset`, where)];
  const { calls, problems } = lowerPresetStep({ ...step, sel: String(step.sel ?? ''), preset: step.preset }, catalog);
  // A preset whose own defaults fail is preset-invalid at presets.<id>; do not blame the step.
  if (!calls && !expandPreset(catalog.get(step.preset)!.doc).calls) return [];
  const severity = calls ? 'warning' : 'error';
  return problems.map((m) => diag('preset-param-invalid', severity, `${label}: preset "${step.preset}": ${m}`, where));
}

function checkAsset(talk: LoadedTalk, ref: string, where: { file: string; text: string; offset: number }, D: Diagnostic[]) {
  if (!isLocalRef(ref)) return;
  const rel = path.posix.normalize(decodeURI(ref.split(/[?#]/)[0]!));
  if (!talk.host.exists(rel)) D.push(diag('asset-missing', 'error', `missing asset: ${ref}`, where));
  else if (!rel.startsWith('assets/')) D.push(diag('asset-not-in-build', 'warning', `${ref} is outside assets/, which is all the build copies`, where));
}

const SEV = { error: 0, warning: 1, info: 2 } as const;
export function sortDiagnostics(ds: Diagnostic[]): Diagnostic[] {
  return ds.sort((a, b) => (a.file ?? '').localeCompare(b.file ?? '') || (a.line ?? 0) - (b.line ?? 0) || (a.col ?? 0) - (b.col ?? 0) || SEV[a.severity] - SEV[b.severity]);
}
