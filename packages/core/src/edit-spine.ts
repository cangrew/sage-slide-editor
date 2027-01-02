// edit-spine.ts — beat edits on talk.json plus the chapter's motion file: insertBeat,
// deleteBeat, duplicateBeat, moveBeat, setHold, setNotes, setBuilds, setPreset. talk.json keeps its formatting
// and key order; motion registrations move/copy/rename as whole line blocks.
import { parseJsonAst, member, type JsonArray, type JsonNode, type JsonObject } from './jsonast.ts';
import { emit, indentUnit, isPlainJson, itemIndent, itemText, removeMemberPatch, rewriteArrayPatch, setMemberPatch } from './jsonedit.ts';
import type { LoadedTalk, SourceFile } from './load.ts';
import { deletionRange, insertionAfter, quoteId, registrations, renamedBlock } from './motionsrc.ts';
import { EditError, makeEdit, type Edit, type Patch } from './patch.ts';
import type { BeatInput } from './schema.ts';

/** The files a beat edit may touch: talk.json, and each chapter's motion file. */
export interface SpineSources {
  spine: SourceFile;
  /** Motion source of a chapter (by chapter id), if it has one. */
  motion?: (chapterId: string) => SourceFile | undefined;
}

/** SpineSources for a loaded talk. */
export function spineSources(t: LoadedTalk): SpineSources {
  if (!t.spineFile) throw new EditError('no-spine', 'talk has no talk.json');
  const all = [...t.chapters, ...(t.publicChapter ? [t.publicChapter] : [])];
  return { spine: t.spineFile, motion: (id) => all.find((c) => c.id === id)?.motion ?? undefined };
}

interface ChapterRef { obj: JsonObject; beats: JsonArray; id: string }

function chapters(ast: JsonNode): ChapterRef[] {
  const out: ChapterRef[] = [];
  const add = (n: JsonNode | undefined, fallbackId?: string) => {
    if (n?.kind !== 'object') return;
    const idv = member(n, 'id')?.value, b = member(n, 'beats')?.value;
    const id = idv?.kind === 'literal' && typeof idv.value === 'string' ? idv.value : fallbackId;
    if (id && b?.kind === 'array') out.push({ obj: n, beats: b, id });
  };
  const chs = member(ast, 'chapters')?.value;
  if (chs?.kind === 'array') chs.items.forEach((c) => add(c));
  add(member(ast, 'public')?.value, 'public');
  return out;
}

export const beatIdOf = (n: JsonNode) => { const v = member(n, 'id')?.value; return v?.kind === 'literal' ? String(v.value) : null; };

function splitRef(ref: string): [string, string] {
  const i = ref.indexOf('.');
  if (i <= 0) throw new EditError('bad-ref', `beat ref must be "chapter.beat", got "${ref}"`);
  return [ref.slice(0, i), ref.slice(i + 1)];
}

/** Find a beat's spine object by `chapter.beat` ref (chapters, then the public block). */
export function locate(src: SpineSources, ref: string) {
  const ast = parseJsonAst(src.spine.text);
  const [chId, bId] = splitRef(ref);
  const ch = chapters(ast).find((c) => c.id === chId);
  if (!ch) throw new EditError('no-chapter', `no chapter "${chId}"`);
  const index = ch.beats.items.findIndex((b) => beatIdOf(b) === bId);
  if (index < 0) throw new EditError('no-beat', `no beat "${ref}"`);
  return { ast, ch, index, node: ch.beats.items[index] as JsonObject, chId, bId };
}

function chapter(src: SpineSources, chId: string) {
  const ast = parseJsonAst(src.spine.text);
  const ch = chapters(ast).find((c) => c.id === chId);
  if (!ch) throw new EditError('no-chapter', `no chapter "${chId}"`);
  return ch;
}

function finish(src: SpineSources, patches: Patch[], extra: SourceFile[] = []): Edit {
  const texts: Record<string, string> = { [src.spine.path]: src.spine.text };
  for (const f of extra) texts[f.path] = f.text;
  return makeEdit(texts, patches);
}

const fmtNum = (n: number) => +n.toFixed(6);

/** Set (or with null, remove) a beat's explicit hold. */
export function setHold(src: SpineSources, ref: string, hold: number | null): Edit {
  if (hold !== null && !(hold >= 0 && Number.isFinite(hold))) throw new EditError('bad-hold', `hold must be a non-negative number`);
  const { node } = locate(src, ref);
  const f = src.spine.path, t = src.spine.text;
  const p = hold === null ? removeMemberPatch(f, t, node, 'hold') : setMemberPatch(f, t, node, 'hold', fmtNum(hold));
  return finish(src, p ? [p] : []);
}

/** Set (or with null, remove) a beat's speaker notes. */
export function setNotes(src: SpineSources, ref: string, notes: string | null): Edit {
  const { node } = locate(src, ref);
  const f = src.spine.path, t = src.spine.text;
  const p = notes === null ? removeMemberPatch(f, t, node, 'notes') : setMemberPatch(f, t, node, 'notes', notes);
  return finish(src, p ? [p] : []);
}

/** One build step as written to talk.json (its shape is checked by the caller, not here). */
export type BuildStepInput = Readonly<Record<string, unknown>>;

/** Most steps one beat's builds may hold. */
export const MAX_BUILD_STEPS = 500;

const isStep = (s: unknown) => typeof s === 'object' && s !== null && !Array.isArray(s) && isPlainJson(s);

/** Refuse builds that talk.json cannot hold as written: only null or plain step objects pass. */
function checkBuilds(builds: unknown): void {
  if (builds === null) return;
  if (!Array.isArray(builds)) throw new EditError('bad-builds', 'builds must be an array of step objects or null');
  if (builds.length > MAX_BUILD_STEPS) throw new EditError('bad-builds', `a beat holds at most ${MAX_BUILD_STEPS} build steps`);
  if (!isPlainJson(builds) || !builds.every(isStep)) throw new EditError('bad-builds', 'each build step must be a plain JSON object (finite numbers, no holes)');
}

/** Replace (or with null, remove) a beat's builds array. */
export function setBuilds(src: SpineSources, ref: string, builds: readonly BuildStepInput[] | null): Edit {
  checkBuilds(builds);
  const { node } = locate(src, ref);
  if (node.members.filter((m) => m.key === 'builds').length > 1) throw new EditError('duplicate-key', `beat "${ref}" has more than one "builds" key`);
  const f = src.spine.path, t = src.spine.text;
  const p = builds === null ? removeMemberPatch(f, t, node, 'builds') : setMemberPatch(f, t, node, 'builds', builds);
  return finish(src, p ? [p] : []);
}

export interface InsertBeatOptions {
  /** Also add an empty `Talk.beat` registration to the chapter's motion file (default true). */
  motionStub?: boolean;
}

/** Beat fields setBeatProps may change (talk.json only; null removes a flag). */
export interface BeatProps { label?: string; backup?: boolean | null; dark?: boolean | null }
/** Chapter fields setChapterProps may change (talk.json only; null removes a flag). */
export interface ChapterProps { label?: string; dark?: boolean | null; private?: boolean | null; backup?: boolean | null }

/**
 * Set or remove members of one spine object, one property at a time (each against the text the
 * previous one produced, so neighbouring separators stay consistent), as a single Edit.
 */
function setProps(src: SpineSources, find: (s: SpineSources) => JsonObject, props: Readonly<Record<string, unknown>>, allowed: readonly string[], what: string): Edit {
  let text = src.spine.text;
  for (const [k, v] of Object.entries(props)) {
    if (!allowed.includes(k)) throw new EditError('bad-prop', `${what} property "${k}" cannot be set here`);
    if (v === undefined) continue;
    if (k === 'label' ? typeof v !== 'string' : v !== null && typeof v !== 'boolean') throw new EditError('bad-value', `${what} ${k} must be ${k === 'label' ? 'a string' : 'a boolean or null'}`);
    const obj = find({ ...src, spine: { path: src.spine.path, text } });
    const p = v === null ? removeMemberPatch(src.spine.path, text, obj, k) : setMemberPatch(src.spine.path, text, obj, k, v);
    if (p) text = text.slice(0, p.range[0]) + p.newText + text.slice(p.range[1]);
  }
  return finish(src, text === src.spine.text ? [] : [{ file: src.spine.path, range: [0, src.spine.text.length], newText: text }]);
}

/** Set a beat's label, backup or dark flag. */
export function setBeatProps(src: SpineSources, ref: string, props: BeatProps): Edit {
  return setProps(src, (s) => locate(s, ref).node, props as Record<string, unknown>, ['label', 'backup', 'dark'], 'beat');
}

/** Set a chapter's label, dark, private or backup flag. */
export function setChapterProps(src: SpineSources, chapterId: string, props: ChapterProps): Edit {
  return setProps(src, (s) => chapter(s, chapterId).obj, props as Record<string, unknown>, ['label', 'dark', 'private', 'backup'], 'chapter');
}

/** Insert a new beat at `index` of a chapter (index = beats.length appends). */
export function insertBeat(src: SpineSources, chapterId: string, index: number, beat: BeatInput, opts: InsertBeatOptions = {}): Edit {
  const ch = chapter(src, chapterId);
  const items = ch.beats.items;
  if (index < 0 || index > items.length) throw new EditError('bad-index', `index ${index} out of range 0..${items.length}`);
  if (!/^[A-Za-z0-9_-]+$/.test(beat.id)) throw new EditError('bad-id', `bad beat id "${beat.id}"`);
  if (items.some((b) => beatIdOf(b) === beat.id)) throw new EditError('duplicate-beat', `beat "${chapterId}.${beat.id}" exists`);
  const t = src.spine.text, f = src.spine.path, ind = itemIndent(t, ch.beats);
  const texts = items.map((b) => itemText(t, b, ind));
  texts.splice(index, 0, emit(beat, ind, indentUnit(t)));
  const patches: Patch[] = [rewriteArrayPatch(f, t, ch.beats, texts, true)];
  const extra: SourceFile[] = [];
  const mf = src.motion?.(chapterId);
  if (mf && opts.motionStub !== false) {
    const regs = registrations(mf.text);
    const prevId = index > 0 ? beatIdOf(items[index - 1]!) : null;
    const prev = prevId ? regs.find((r) => r.id === `${chapterId}.${prevId}`) : undefined;
    const ins = insertionAfter(mf.text, prev, `Talk.beat('${chapterId}.${beat.id}', (B) => {\n});\n`);
    patches.push({ file: mf.path, range: [ins.at, ins.at], newText: ins.newText });
    extra.push(mf);
  }
  return finish(src, patches, extra);
}

/** Delete a beat and (by default) its motion registration. */
export function deleteBeat(src: SpineSources, ref: string, opts: { motion?: boolean } = {}): Edit {
  const { ch, index, chId } = locate(src, ref);
  const t = src.spine.text, f = src.spine.path, ind = itemIndent(t, ch.beats);
  const texts = ch.beats.items.map((b) => itemText(t, b, ind));
  texts.splice(index, 1);
  const patches: Patch[] = [rewriteArrayPatch(f, t, ch.beats, texts)];
  const extra: SourceFile[] = [];
  const mf = src.motion?.(chId);
  const reg = mf && opts.motion !== false ? registrations(mf.text).find((r) => r.id === ref) : undefined;
  if (mf && reg) { patches.push({ file: mf.path, range: deletionRange(mf.text, reg), newText: '' }); extra.push(mf); }
  return finish(src, patches, extra);
}

/** Copy a beat (spine entry and motion registration) right after itself under `newId`. */
export function duplicateBeat(src: SpineSources, ref: string, newId: string, label?: string): Edit {
  const { ch, index, node, chId } = locate(src, ref);
  if (!/^[A-Za-z0-9_-]+$/.test(newId)) throw new EditError('bad-id', `bad beat id "${newId}"`);
  if (ch.beats.items.some((b) => beatIdOf(b) === newId)) throw new EditError('duplicate-beat', `beat "${chId}.${newId}" exists`);
  const t = src.spine.text, f = src.spine.path, ind = itemIndent(t, ch.beats);
  const texts = ch.beats.items.map((b) => itemText(t, b, ind));
  // copy the raw object text, then rewrite its id (and label) in place
  const copyPatches = [setMemberPatch('x', t, node, 'id', newId), ...(label !== undefined ? [setMemberPatch('x', t, node, 'label', label)] : [])]
    .sort((a, b) => b.range[0] - a.range[0]);
  let copy = t;
  for (const p of copyPatches) copy = copy.slice(0, p.range[0]) + p.newText + copy.slice(p.range[1]);
  const shift = copy.length - t.length;
  texts.splice(index + 1, 0, itemText(copy, { ...node, end: node.end + shift }, ind));
  const patches: Patch[] = [rewriteArrayPatch(f, t, ch.beats, texts)];
  const extra: SourceFile[] = [];
  const mf = src.motion?.(chId);
  const reg = mf ? registrations(mf.text).find((r) => r.id === ref) : undefined;
  if (mf && reg) {
    const ins = insertionAfter(mf.text, reg, renamedBlock(mf.text, reg, `${chId}.${newId}`));
    patches.push({ file: mf.path, range: [ins.at, ins.at], newText: ins.newText });
    extra.push(mf);
  }
  return finish(src, patches, extra);
}

/**
 * Move a beat to `toIndex` of chapter `toChapter` (index in the target list after removal).
 * Across chapters the beat's id becomes `toChapter.<beat>`, so its registration moves to the
 * target chapter's motion file and is renamed.
 */
export function moveBeat(src: SpineSources, ref: string, toChapter: string, toIndex: number): Edit {
  const { ch, index, node, chId, bId } = locate(src, ref);
  const t = src.spine.text, f = src.spine.path;
  if (toChapter === chId) {
    const ind = itemIndent(t, ch.beats);
    const texts = ch.beats.items.map((b) => itemText(t, b, ind));
    const [moved] = texts.splice(index, 1);
    if (toIndex < 0 || toIndex > texts.length) throw new EditError('bad-index', `index ${toIndex} out of range 0..${texts.length}`);
    texts.splice(toIndex, 0, moved!);
    return finish(src, [rewriteArrayPatch(f, t, ch.beats, texts)]);
  }
  const to = chapter(src, toChapter);
  if (to.beats.items.some((b) => beatIdOf(b) === bId)) throw new EditError('duplicate-beat', `beat "${toChapter}.${bId}" exists`);
  if (toIndex < 0 || toIndex > to.beats.items.length) throw new EditError('bad-index', `index ${toIndex} out of range 0..${to.beats.items.length}`);
  const fromInd = itemIndent(t, ch.beats), toInd = itemIndent(t, to.beats);
  const fromTexts = ch.beats.items.map((b) => itemText(t, b, fromInd));
  fromTexts.splice(index, 1);
  const toTexts = to.beats.items.map((b) => itemText(t, b, toInd));
  toTexts.splice(toIndex, 0, itemText(t, node, toInd));
  const patches: Patch[] = [rewriteArrayPatch(f, t, ch.beats, fromTexts), rewriteArrayPatch(f, t, to.beats, toTexts, true)];
  const extra = new Map<string, SourceFile>();
  const mf = src.motion?.(chId), mt = src.motion?.(toChapter);
  const reg = mf ? registrations(mf.text).find((r) => r.id === ref) : undefined;
  const newRef = `${toChapter}.${bId}`;
  if (mf && reg) {
    extra.set(mf.path, mf);
    if (mt && mt.path === mf.path) patches.push({ file: mf.path, range: [reg.idStart, reg.idEnd], newText: quoteId(newRef, reg.quote) });
    else if (mt) {
      const regsT = registrations(mt.text);
      const prevId = toIndex > 0 ? beatIdOf(to.beats.items[toIndex - 1]!) : null;
      const prev = prevId ? regsT.find((r) => r.id === `${toChapter}.${prevId}`) : undefined;
      const ins = insertionAfter(mt.text, prev, renamedBlock(mf.text, reg, newRef));
      patches.push({ file: mf.path, range: deletionRange(mf.text, reg), newText: '' }, { file: mt.path, range: [ins.at, ins.at], newText: ins.newText });
      extra.set(mt.path, mt);
    } else throw new EditError('no-motion-file', `chapter "${toChapter}" has no motion file to move the registration into`);
  }
  return finish(src, patches, [...extra.values()]);
}

/** Preset ids are lowercase slugs like "fly-in" (the sage-preset/1 id rule). */
const PRESET_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const PRESET_MEMBERS = new Set(['format', 'id', 'name', 'category', 'description', 'dur', 'params', 'calls', 'made']);
const PRESET_CATEGORIES = new Set(['entrance', 'emphasis', 'exit', 'path']);
const CALL_FNS = new Set(['anim', 'draw', 'type']);
/** Strings and keys in calls and params reach CSS; refuse anything that could fetch, run script or end a declaration. */
const UNSAFE_CSS = /url\s*\(|expression\s*\(|javascript:|@import|[\\<>;"'\n\r]/i;
/** Keyframe property names are lowercase CSS names; B1.1's KEYFRAME_PROPS allowlist replaces this. */
const KF_PROP = /^[a-z]+(?:-[a-z]+)*$/;
/** The sage-preset/1 limits (B1.1) and the B1.2 nesting cap. */
const MAX_CALLS = 8, MAX_KEYFRAMES = 32, MAX_DUR = 60, MAX_DEPTH = 32, MAX_ID = 64, MAX_PRESET_CHARS = 64 * 1024;

function unsafeValues(v: unknown, at: string, depth = 0): string[] {
  if (depth > MAX_DEPTH) return [`${at}: nested deeper than ${MAX_DEPTH}`];
  if (typeof v === 'string') return UNSAFE_CSS.test(v) ? [`${at}: unsafe CSS value`] : [];
  if (typeof v === 'number') return Number.isFinite(v) ? [] : [`${at}: must be a finite number`];
  if (Array.isArray(v)) return v.flatMap((x, i) => unsafeValues(x, `${at}.${i}`, depth + 1));
  if (!isPlainObject(v)) return [];
  return Object.entries(v).flatMap(([k, x]) => [...(UNSAFE_CSS.test(k) ? [`${at}: unsafe key`] : []), ...unsafeValues(x, `${at}.${k}`, depth + 1)]);
}

const isDur = (v: unknown): boolean => typeof v === 'number' ? Number.isFinite(v) && v > 0 && v <= MAX_DUR : typeof v === 'string' && v !== '';

function callProblems(c: unknown, i: number): string[] {
  const at = `calls.${i}`;
  if (!isPlainObject(c)) return [`${at}: must be an object`];
  const problems: string[] = [];
  if (typeof c.fn !== 'string' || !CALL_FNS.has(c.fn)) problems.push(`${at}.fn: must be anim, draw or type`);
  if (!isDur(c.dur)) problems.push(`${at}.dur: must be a number in (0, ${MAX_DUR}] or an expression`);
  if (!Array.isArray(c.kf) || c.kf.length === 0 || c.kf.length > MAX_KEYFRAMES || !c.kf.every(isPlainObject)) {
    problems.push(`${at}.kf: must be an array of 1 to ${MAX_KEYFRAMES} keyframes`);
  } else if (c.kf.some((k) => Object.keys(k).some((p) => !KF_PROP.test(p)))) problems.push(`${at}.kf: property names must be lowercase CSS names`);
  return [...problems, ...unsafeValues(c, at)];
}

/**
 * Structural checks a talk preset must pass before it is written: the sage-preset/1 shape,
 * no unknown or code members, no unsafe CSS in calls or params, and the size limits. parsePreset (B1.1) is not on this
 * branch yet; when it lands, its problems replace this list.
 */
function presetProblems(id: string, doc: unknown): string[] {
  if (!isPlainObject(doc)) return ['a preset must be an object'];
  const problems = Object.keys(doc).filter(k => !PRESET_MEMBERS.has(k)).map(k => `${k}: unknown property`);
  if (doc.format !== 'sage-preset/1') problems.push('format: must be "sage-preset/1"');
  if (doc.id !== id) problems.push(`id: must be "${id}", the key it is stored under`);
  if (typeof doc.name !== 'string' || doc.name === '') problems.push('name: must be a non-empty string');
  if (typeof doc.category !== 'string' || !PRESET_CATEGORIES.has(doc.category)) problems.push('category: must be entrance, emphasis, exit or path');
  if (doc.description !== undefined && typeof doc.description !== 'string') problems.push('description: must be a string');
  if (typeof doc.dur !== 'number' || !isDur(doc.dur)) problems.push(`dur: must be a number in (0, ${MAX_DUR}]`);
  if (doc.made !== undefined && doc.made !== 'app' && doc.made !== 'claude') problems.push('made: must be "app" or "claude"');
  if (doc.params !== undefined && !isPlainObject(doc.params)) problems.push('params: must be an object');
  else problems.push(...unsafeValues(doc.params, 'params'));
  const calls = doc.calls;
  if (!Array.isArray(calls) || calls.length === 0 || calls.length > MAX_CALLS) problems.push(`calls: must be an array of 1 to ${MAX_CALLS} calls`);
  else problems.push(...calls.flatMap(callProblems));
  if (!problems.length && JSON.stringify(doc).length > MAX_PRESET_CHARS) problems.push(`the preset is larger than ${MAX_PRESET_CHARS} characters`);
  return problems;
}

/** A repeated key would make the edit target a copy the loader ignores (JSON.parse keeps the last). */
const isDuplicated = (o: JsonObject, key: string): boolean => o.members.filter((m) => m.key === key).length > 1;

/** Add, replace or (with null) remove a talk-local preset in talk.json's presets section. */
export function setPreset(src: SpineSources, id: string, doc: unknown): Edit {
  if (id.length > MAX_ID || !PRESET_ID.test(id)) throw new EditError('bad-preset-id', `preset id must be a lowercase slug like "fly-in" of at most ${MAX_ID} characters, got "${id.slice(0, MAX_ID)}"`);
  if (doc !== null) {
    const problems = presetProblems(id, doc);
    if (problems.length) throw new EditError('bad-preset', `preset "${id}" is invalid: ${problems.join('; ')}`);
  }
  const f = src.spine.path, t = src.spine.text;
  const root = parseJsonAst(t);
  if (root.kind !== 'object') throw new EditError('bad-spine', 'talk.json is not an object');
  if (isDuplicated(root, 'presets')) throw new EditError('bad-presets', 'talk.json has more than one presets member');
  const presets = member(root, 'presets')?.value;
  if (presets && presets.kind !== 'object') throw new EditError('bad-presets', 'talk.json presets is not an object');
  if (presets && isDuplicated(presets, id)) throw new EditError('bad-presets', `talk.json presets has more than one "${id}" member`);
  if (doc !== null) return finish(src, [presets ? setMemberPatch(f, t, presets, id, doc) : setMemberPatch(f, t, root, 'presets', { [id]: doc })]);
  if (!presets || !member(presets, id)) return finish(src, []);
  const p = presets.members.length === 1 ? removeMemberPatch(f, t, root, 'presets') : removeMemberPatch(f, t, presets, id);
  return finish(src, p ? [p] : []);
}
