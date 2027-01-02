// edit.ts — talk.edit and talk.revert (PLAN 2 autosave rule, 4 source-edit API, 13 risk 5).
//
// An edit is computed by @sage/core against the files as they are on disk now, then written
// atomically: every touched file is announced to the watcher (so the change is labelled 'app')
// and written to a temp file before any is renamed into place. The result carries the inverse
// patches plus a digest of each touched file as the edit left it. talk.revert applies such an
// inverse only if every file still has that digest, or if Claude's logged writes chain from it to
// the file as it is now and the inverse rebases across them; otherwise an undo would clobber an
// external or Claude edit that landed in between (EditConflict).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  EditError, applyPatches, assignId, deleteElement, deleteSvgParts, insertSvgElement, insertElement, isAddress, parseAddress, rebasePatches, recordTalk, deleteBeat, duplicateBeat, groupElements, insertBeat, loadTalk, loadTalkFrom, makeEdit, moveBeat, pasteElement, pasteIds, reorderElement, sceneElements, setArrow, setAttr,
  setBeatProps, setBuilds, setChapterProps, setCue, deleteCue, insertCue, setHold, setNotes, setPreset, setStyle, setSvgAttrs, setText, spineSources, stretchBeat, ungroupElement,
  type Edit, type FileHost, type LoadedTalk, type Patch, type SourceFile,
} from '@sage/core';
import { guardMotionTargets } from './edit-guards.ts';
import { ErrorCode, MAX_BATCH_OPS, MAX_DELETE_KEYS, RpcError, type EditOps, type EditParams, type Inverse, type StretchSkip } from './protocol.ts';
import type { TalkWatcher, WriteAuthor } from './watcher.ts';
import type { LogStep, WriteLog } from './claude/turn.ts';

export const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');

/** What an applied edit wrote: the new texts by file and their inverse. */
export interface Applied {
  changed: string[];
  inverse: Inverse;
  stretch?: { stretched: number; skipped: StretchSkip[] };
  /** An element op on an address: the id the edit gave the element. */
  assigned?: string;
}

const failed = (e: unknown): never => {
  if (e instanceof EditError) throw new RpcError(ErrorCode.EditFailed, e.message, { code: e.code });
  throw e;
};

/** The talk's scene files (layers, chapter scenes, public scene) by path. */
export function sceneFiles(talk: LoadedTalk): Map<string, SourceFile> {
  const files = new Map<string, SourceFile>();
  if (talk.layers) files.set(talk.layers.path, talk.layers);
  for (const c of [...talk.chapters, ...(talk.publicChapter ? [talk.publicChapter] : [])]) if (c.scene) files.set(c.scene.path, c.scene);
  return files;
}

/** Every element id across the talk's scene files, so a new id never collides with one in another scene. */
export function takenIds(talk: LoadedTalk): Set<string> {
  const taken = new Set<string>();
  for (const f of sceneFiles(talk).values()) for (const e of sceneElements(f.text)) if (e.id) taken.add(e.id);
  return taken;
}

/** A lookup of the scene file that holds #id; it parses each scene file once, on the first lookup that needs it. */
function sceneFinder(talk: LoadedTalk): (id: string, scene?: string) => SourceFile {
  const files = sceneFiles(talk);
  let holders: Map<string, SourceFile[]> | undefined;
  const index = () => {
    const m = new Map<string, SourceFile[]>();
    for (const f of files.values()) for (const id of new Set(sceneElements(f.text).map((e) => e.id))) if (id) m.set(id, [...(m.get(id) ?? []), f]);
    return m;
  };
  return (id, scene) => {
    if (scene !== undefined) {
      const f = files.get(scene);
      if (!f) throw new RpcError(ErrorCode.EditFailed, `${scene} is not a scene of this talk`, { code: 'no-scene' });
      return f;
    }
    const hits = (holders ??= index()).get(id) ?? [];
    if (!hits.length) throw new RpcError(ErrorCode.EditFailed, `no element #${id} in any scene file (generated elements cannot be edited here)`, { code: 'no-element' });
    if (hits.length > 1) throw new RpcError(ErrorCode.EditFailed, `#${id} is in ${hits.map((f) => f.path).join(' and ')}; name the scene`, { code: 'duplicate-element' });
    return hits[0]!;
  };
}

/** The scene file that holds #id. */
export const sceneFor = (talk: LoadedTalk, id: string, scene?: string): SourceFile => sceneFinder(talk)(id, scene);

/**
 * Element ids whose text the film rewrites while it plays: targets of count, type, or a
 * `B.set` that steps `text`. Editing such an element in place would capture whatever the
 * runtime happened to show and write it into the source.
 */
export function runtimeTextKeys(talk: LoadedTalk): string[] {
  const rec = recordTalk(talk);
  const keys = new Set<string>();
  for (const b of rec.beats.values()) for (const c of b.calls) {
    const m = c.method.replace(/^T\./, '');
    if (m === 'count' || m === 'type' || c.fn === 'type' || (m === 'set' && c.keys?.includes('text'))) {
      for (const i of c.targets) { const el = rec.elements[i]; if (el) keys.add(el.key); }
    }
  }
  return [...keys];
}

/**
 * Refuses a text edit that would contain runtime-rewritten text (PLAN 13, risk 4). `key` is
 * the element's recording key when it differs from `#id` (an addressed element, `#g1/1`).
 */
function guardRuntimeText(keys: readonly string[], id: string, html: string, key = '#' + id) {
  const hits = keys.filter((k) => {
    if (k === key || k.startsWith(key + '/')) return true; // the element or an unnamed descendant
    const own = /^#([^/]+)/.exec(k)?.[1];
    return !!own && new RegExp(`\\bid\\s*=\\s*["']${own.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`).test(html); // a named descendant
  });
  if (hits.length) {
    throw new RpcError(ErrorCode.EditFailed, `#${id} contains text the film rewrites while it plays (${hits.join(', ')}); edit it in the beat's motion instead`, { code: 'runtime-text' });
  }
}

/** Checks a text edit for runtime text: at once for a single edit, at the end of a batch. */
export type RuntimeGuard = (id: string, html: string, key?: string) => void;
const guardNow = (talk: LoadedTalk): RuntimeGuard => (id, html, key) => guardRuntimeText(runtimeTextKeys(talk), id, html, key);

type ElementParams = Extract<EditParams, { op: 'setText' | 'setStyle' | 'setAttr' | 'setSvgAttrs' | 'deleteElement' | 'reorderElement' }>;
const ELEMENT_OPS: ReadonlySet<string> = new Set(['setText', 'setStyle', 'setAttr', 'setSvgAttrs', 'deleteElement', 'reorderElement']);

/** The element an element op names (an id or an address), or undefined for other ops. */
const elementOp = (p: EditParams): ElementParams | undefined => (ELEMENT_OPS.has(p.op) ? (p as ElementParams) : undefined);

/**
 * An element op on an address (an element without an id, `g1>div.t`): in one edit, the
 * element gets a readable unique id and the op runs on it. The edit is a single patch from the
 * new id to the op's change, so one undo takes both back. A deleted element names no id.
 */
function addressedEdit(talk: LoadedTalk, p: ElementParams, guard: RuntimeGuard): Edit & { assigned?: string } {
  const base = parseAddress(p.args.id)?.base;
  if (!base) throw new EditError('bad-address', `"${p.args.id}" is not an element address`);
  const scene = sceneFor(talk, base, p.args.scene);
  const r = assignId(scene, p.args.id, takenIds(talk));
  let op: Edit;
  switch (p.op) {
    case 'setText':
      guard(r.id, p.args.html, r.key);
      op = setText(r.scene, r.id, p.args.html);
      break;
    case 'setStyle': op = setStyle(r.scene, r.id, p.args.style); break;
    case 'setAttr': op = setAttr(r.scene, r.id, p.args.name, p.args.value); break;
    case 'deleteElement': op = deleteElement(r.scene, r.id); break;
    case 'reorderElement': op = reorderElement(r.scene, r.id, p.args.to); break;
    case 'setSvgAttrs': op = setSvgAttrs(r.scene, r.id, p.args.attrs); break;
  }
  if (p.op === 'reorderElement' && !op.patches.length) return makeEdit({ [scene.path]: scene.text }, []); // already there: no id written
  const next = applyPatches(r.scene.text, op.patches, scene.path);
  const e = makeEdit({ [scene.path]: scene.text }, [{ file: scene.path, range: [0, scene.text.length], newText: next }]);
  return p.op === 'deleteElement' ? e : { ...e, assigned: r.id };
}

/** insertSvgElement into the scene holding the parent; a new id must be free in every scene, not just that one. */
function insertSvgEdit(talk: LoadedTalk, a: EditOps['insertSvgElement']): Edit {
  const scene = sceneFor(talk, parseAddress(a.parent)?.base ?? a.parent, a.scene);
  const id = a.attrs?.id;
  if (typeof id === 'string' && takenIds(talk).has(id)) throw new EditError('duplicate-id', `#${id} already exists in a scene of this talk`);
  return insertSvgElement(scene, a);
}

/** insertElement: into the scene holding #root (never the layers file), with an id no scene has yet. */
function insertEdit(talk: LoadedTalk, args: Extract<EditParams, { op: 'insertElement' }>['args']): Edit {
  const scene = sceneFor(talk, args.root);
  if (scene === talk.layers) throw new EditError('layers-root', `#${args.root} is in the layers file; insert into a chapter's .scene root`);
  if (takenIds(talk).has(args.id)) throw new EditError('duplicate-id', `#${args.id} already exists in a scene of this talk`);
  return insertElement(scene, args);
}

/**
 * pasteElement: in the chapter scene holding #root (never the layers file), refusing a new id
 * (the root's or a remapped descendant's) that any scene of the talk already has. The core checks the html first.
 */
function pasteEdit(talk: LoadedTalk, a: EditOps['pasteElement']): Edit {
  const scene = sceneFor(talk, a.root);
  if (scene === talk.layers) throw new EditError('layers-root', `#${a.root} is in the layers file; paste into a chapter's .scene root`);
  // the core's own parse: an unsafe or many-rooted fragment is unsafe-html before any id is checked
  const ids = pasteIds(a.html, a.id);
  const taken = takenIds(talk);
  const hit = ids.find((id) => taken.has(id));
  if (hit !== undefined) throw new EditError('duplicate-id', `#${hit} already exists in a scene of this talk`);
  return pasteElement(scene, a);
}

/** A group or ungroup edit, once guardMotionTargets accepts it (for every author). */
function guarded(talk: LoadedTalk, e: Edit, wrapper: string): Edit {
  guardMotionTargets(talk, e, wrapper);
  return e;
}

/** deleteSvgParts in the one scene that holds every key's id (or base id); keys across scenes are refused. */
function deleteSvgEdit(talk: LoadedTalk, a: EditOps['deleteSvgParts']): Edit {
  // fail fast on an oversized request, before any scene file is parsed
  if (a.keys.length > MAX_DELETE_KEYS) throw new EditError('too-many-keys', `deleteSvgParts takes at most ${MAX_DELETE_KEYS} keys, got ${a.keys.length}`);
  const bases = new Set(a.keys.map((k) => parseAddress(k)?.base ?? k));
  const find = sceneFinder(talk);
  const scenes = new Map([...bases].map((id) => find(id, a.scene)).map((f) => [f.path, f]));
  if (scenes.size > 1) throw new EditError('cross-scene', `the keys are in ${[...scenes.keys()].join(' and ')}; delete the parts of one scene at a time`);
  return deleteSvgParts([...scenes.values()][0]!, a.keys);
}
/** Computes the core Edit for an op against the talk as loaded from disk. */
export function computeEdit(
  talk: LoadedTalk, p: EditParams, guard: RuntimeGuard = guardNow(talk),
): Edit & { stretch?: Applied['stretch']; assigned?: string } {
  try {
    const spine = () => spineSources(talk);
    const el = elementOp(p);
    if (el && isAddress(el.args.id)) return addressedEdit(talk, el, guard);
    switch (p.op) {
      case 'batch': return foldEdits(talk, p.args.ops);
      case 'setText': {
        const scene = sceneFor(talk, p.args.id, p.args.scene);
        guard(p.args.id, p.args.html);
        return setText(scene, p.args.id, p.args.html);
      }
      case 'setStyle': return setStyle(sceneFor(talk, p.args.id, p.args.scene), p.args.id, p.args.style);
      case 'setAttr': return setAttr(sceneFor(talk, p.args.id, p.args.scene), p.args.id, p.args.name, p.args.value);
      case 'deleteElement': return deleteElement(sceneFor(talk, p.args.id, p.args.scene), p.args.id);
      case 'reorderElement': return reorderElement(sceneFor(talk, p.args.id, p.args.scene), p.args.id, p.args.to);
      case 'setArrow': {
        const { id, scene, ...props } = p.args;
        return setArrow(sceneFor(talk, id, scene), id, props);
      }
      case 'setSvgAttrs': return setSvgAttrs(sceneFor(talk, p.args.id, p.args.scene), p.args.id, p.args.attrs);
      case 'insertSvgElement': return insertSvgEdit(talk, p.args);
      case 'deleteSvgParts': return deleteSvgEdit(talk, p.args);
      case 'insertBeat': return insertBeat(spine(), p.args.chapter, p.args.index, p.args.beat);
      case 'deleteBeat': return deleteBeat(spine(), p.args.ref);
      case 'duplicateBeat': return duplicateBeat(spine(), p.args.ref, p.args.newId, p.args.label);
      case 'moveBeat': return moveBeat(spine(), p.args.ref, p.args.chapter, p.args.index);
      case 'setHold': return setHold(spine(), p.args.ref, p.args.hold);
      case 'setNotes': return setNotes(spine(), p.args.ref, p.args.notes);
      case 'setBuilds': return setBuilds(spine(), p.args.ref, p.args.builds);
      case 'setPreset': return setPreset(spine(), p.args.id, p.args.preset);
      case 'stretchBeat': {
        const r = stretchBeat(spine(), p.args.ref, p.args.factor);
        return { patches: r.patches, inverse: r.inverse, stretch: { stretched: r.stretched, skipped: r.skipped } };
      }
      case 'setBeat': return setBeatProps(spine(), p.args.ref, p.args.props);
      case 'setChapter': return setChapterProps(spine(), p.args.chapter, p.args.props);
      case 'pasteElement': return pasteEdit(talk, p.args);
      case 'setCue': return setCue(spine(), p.args.ref, p.args.key, p.args.set);
      case 'deleteCue': return deleteCue(spine(), p.args.ref, p.args.key);
      case 'insertCue': return insertCue(spine(), p.args.ref, p.args.cue);
      case 'insertElement': return insertEdit(talk, p.args);
      case 'groupElements': return guarded(talk, groupElements(sceneFor(talk, p.args.ids[0] ?? '', p.args.scene), p.args, takenIds(talk)), p.args.id);
      case 'ungroupElement': return guarded(talk, ungroupElement(sceneFor(talk, p.args.id, p.args.scene), p.args), p.args.id);
    }
  } catch (e) { return failed(e); }
}

/** A host that reads `overlay` (file -> text) first and falls back to `base`. */
export function overlayHost(base: FileHost, overlay: ReadonlyMap<string, string>): FileHost {
  return {
    read: (rel) => (overlay.has(rel) ? overlay.get(rel)! : base.read(rel)),
    exists: (rel) => overlay.has(rel) || base.exists(rel),
  };
}

export const MAX_BATCH = MAX_BATCH_OPS;
export type ComputeStep = (talk: LoadedTalk, p: EditParams, guard: RuntimeGuard) => Edit;

/** Refuses a step a batch cannot hold: a nested batch, stretchBeat, or an element op on an address. */
function refuseStep(p: EditParams) {
  const op = (p as { op: string }).op;
  if (op === 'batch') throw new EditError('batch-nested', 'a batch cannot contain a batch');
  if (op === 'stretchBeat') throw new EditError('batch-op', 'stretchBeat cannot run inside a batch');
  const id = elementOp(p)?.args.id;
  if (id !== undefined && isAddress(id)) throw new EditError('batch-address', `"${id}" is an element address; give the element an id first`);
}

/** Runs step `i`, naming it in any RpcError or EditError (data.code kept). */
function atStep<T>(i: number, fn: () => T): T {
  try { return fn(); } catch (e) {
    const where = `step ${i + 1}`;
    if (e instanceof RpcError) throw new RpcError(e.code, `${where}: ${e.message}`, e.data);
    if (e instanceof EditError) throw new RpcError(ErrorCode.EditFailed, `${where}: ${e.message}`, { code: e.code });
    throw e;
  }
}

/** A text edit whose runtime-text check waits for the end of the batch. */
interface PendingGuard { step: number; args: Parameters<RuntimeGuard> }

/**
 * Checks every setText step against the runtime-text keys of the talk the batch leaves, so a
 * batch records the talk at most once whatever its steps change (scenes, lib or motion).
 */
function guardBatch(final: LoadedTalk, pending: readonly PendingGuard[]) {
  if (!pending.length) return;
  let keys: string[];
  try { keys = runtimeTextKeys(final); } catch (e) { return failed(e); }
  for (const { step, args } of pending) atStep(step, () => guardRuntimeText(keys, ...args));
}

/**
 * A batch: each op is computed against the talk as the earlier ops left it (held in an
 * in-memory overlay, nothing is written), and the result is one Edit over every touched file,
 * so one undo takes the whole batch back. Text edits are checked for runtime text once, at the
 * end, against a single recording of the resulting talk.
 */
export function foldEdits(talk: LoadedTalk, ops: readonly EditParams[], compute: ComputeStep = computeEdit): Edit {
  if (ops.length < 1 || ops.length > MAX_BATCH) {
    throw new RpcError(ErrorCode.EditFailed, `a batch holds 1 to ${MAX_BATCH} ops, not ${ops.length}`, { code: 'batch-size' });
  }
  const originals = new Map<string, string>();
  const pending: PendingGuard[] = [];
  let overlay: ReadonlyMap<string, string> = new Map();
  let cur = talk;
  ops.forEach((p, i) => atStep(i, () => {
    refuseStep(p);
    const e = compute(cur, p, (...args) => { pending.push({ step: i, args }); });
    const host = overlayHost(talk.host, overlay);
    const next = new Map(overlay);
    for (const f of new Set(e.patches.map((x) => x.file))) {
      if (!originals.has(f)) originals.set(f, talk.host.read(f) ?? '');
      next.set(f, applyPatches(host.read(f) ?? '', e.patches, f));
    }
    overlay = next;
    cur = loadTalkFrom(overlayHost(talk.host, overlay), talk.dir);
  }));
  guardBatch(cur, pending);
  const patches: Patch[] = [...originals].map(([f, text]) => ({ file: f, range: [0, text.length], newText: overlay.get(f)! }));
  try { return makeEdit(Object.fromEntries(originals), patches); } catch (e) { return failed(e); }
}

/** Resolves a talk-relative path, refusing anything outside the talk or in build/ or .sage/. */
function safePath(root: string, rel: string): string {
  const abs = path.resolve(root, rel);
  const back = path.relative(root, abs).split(path.sep).join('/');
  if (back.startsWith('..') || path.isAbsolute(back) || back !== rel || /^(build|\.sage)(\/|$)/.test(back)) {
    throw new RpcError(ErrorCode.InvalidParams, `${rel} is not a source file of this talk`);
  }
  return abs;
}

/**
 * Writes the new texts: each announced to the watcher and staged under .sage/tmp, then all
 * renamed into place, so a failure while staging leaves every file untouched.
 */
export function writeAll(root: string, watcher: TalkWatcher | null, texts: ReadonlyMap<string, string | Buffer>, author: WriteAuthor = 'app') {
  const tmpDir = path.join(root, '.sage', 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const staged: [tmp: string, abs: string][] = [];
  try {
    let n = 0;
    for (const [rel, text] of texts) {
      const tmp = path.join(tmpDir, `${path.basename(rel)}.tmp-${process.pid}-${Date.now()}-${n++}`);
      fs.writeFileSync(tmp, text);
      staged.push([tmp, safePath(root, rel)]);
    }
  } catch (e) {
    for (const [tmp] of staged) fs.rmSync(tmp, { force: true });
    throw e;
  }
  for (const [rel, text] of texts) watcher?.expectWrite(rel, text, author);
  for (const [tmp, abs] of staged) fs.renameSync(tmp, abs);
}

/** Applies patches (against the given current texts) to disk and returns the inverse. */
function commit(root: string, watcher: TalkWatcher | null, current: ReadonlyMap<string, string>, patches: readonly Patch[], author: WriteAuthor = 'app'): Applied {
  const texts = Object.fromEntries(current);
  let e: Edit;
  try { e = makeEdit(texts, patches); } catch (err) { return failed(err); }
  const next = new Map<string, string>();
  for (const f of new Set(e.patches.map((p) => p.file))) next.set(f, applyPatches(texts[f]!, e.patches, f));
  writeAll(root, watcher, next, author);
  const digests: Record<string, string> = {};
  for (const [f, t] of next) digests[f] = sha256(t);
  return { changed: [...next.keys()].sort(), inverse: { patches: e.inverse, digests } };
}

/**
 * talk.edit: compute against disk, write atomically, return the inverse. `author` labels the
 * writes for the watcher: 'app' for the user's edits, 'claude' for the Claude pane's spine tools.
 */
export function applyEdit(root: string, watcher: TalkWatcher | null, p: EditParams, author: WriteAuthor = 'app'): Applied {
  const talk = loadTalk(root);
  if (!talk.spine) throw new RpcError(ErrorCode.EditFailed, `talk.json cannot be loaded: ${talk.diagnostics.find((d) => d.severity === 'error')?.message ?? 'invalid'}`, { code: 'invalid-spine' });
  const e = computeEdit(talk, p);
  const current = new Map<string, string>();
  for (const f of new Set(e.patches.map((x) => x.file))) current.set(f, fs.readFileSync(safePath(root, f), 'utf8'));
  const out = commit(root, watcher, current, e.patches, author);
  return { ...out, ...(e.stretch ? { stretch: e.stretch } : {}), ...(e.assigned ? { assigned: e.assigned } : {}) };
}

/** The logged steps that take `from` to `to` in order, or null when the log holds no such chain. */
function chainBetween(steps: readonly LogStep[], from: string, to: string): readonly LogStep[] | null {
  for (let i = steps.length - 1; i >= 0; i--) {
    if (steps[i]!.from !== from) continue;
    for (let j = i; j < steps.length && (j === i || steps[j]!.from === steps[j - 1]!.to); j++) {
      if (steps[j]!.to === to) return steps.slice(i, j + 1);
    }
  }
  return null;
}

/** `file`'s inverse patches rebased across Claude's logged writes since `inv` was made, or null. */
function rebased(inv: Inverse, file: string, text: string, log: WriteLog): Patch[] | null {
  const chain = chainBetween(log.get(file) ?? [], inv.digests[file]!, sha256(text));
  if (!chain) return null;
  try {
    return rebasePatches(inv.patches.filter((p) => p.file === file), chain.map((s) => [s.patch]));
  } catch (e) { return failed(e); }
}

/**
 * talk.revert: apply the inverse. A file whose digest changed is rebased across `log` (Claude's
 * writes); when no chain or rebase works for it, the revert is refused with EditConflict.
 */
export function applyInverse(root: string, watcher: TalkWatcher | null, inv: Inverse, log: WriteLog = new Map()): Applied {
  const files = new Set(inv.patches.map((p) => p.file));
  for (const f of files) if (!(f in inv.digests)) throw new RpcError(ErrorCode.InvalidParams, `params.digests: no digest for ${f}`);
  const current = new Map<string, string>();
  const moved = new Map<string, Patch[]>();
  const conflicts: string[] = [];
  for (const f of Object.keys(inv.digests).sort()) {
    let text: string | null = null;
    try { text = fs.readFileSync(safePath(root, f), 'utf8'); } catch (e) { if (e instanceof RpcError) throw e; }
    const patches = text === null || sha256(text) === inv.digests[f] ? undefined : rebased(inv, f, text, log);
    if (text === null || patches === null) conflicts.push(f);
    else {
      current.set(f, text);
      if (patches) moved.set(f, patches);
    }
  }
  if (conflicts.length) {
    throw new RpcError(ErrorCode.EditConflict, `${conflicts.join(', ')} changed since this edit; it can no longer be undone`, { files: conflicts });
  }
  const patches = inv.patches.filter((p) => !moved.has(p.file)).concat(...moved.values());
  return commit(root, watcher, current, patches);
}

/**
 * A computed text edit (theme.apply, fonts.add): `make` gets the current texts of `files`
 * (a missing file reads as '', and is created) and returns patches against them. Binary files
 * are written first, each announced and atomic, and are not part of the inverse: an undo
 * restores the text files and leaves the extra files (fonts) in place, unreferenced.
 */
export function applyComputed(
  root: string, watcher: TalkWatcher | null, files: readonly string[], make: (texts: Readonly<Record<string, string>>) => Patch[],
  binaries: readonly { rel: string; content: Buffer }[] = [], author: WriteAuthor = 'app',
): Applied {
  const current = new Map<string, string>();
  for (const f of files) {
    const abs = safePath(root, f);
    current.set(f, fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '');
  }
  const patches = make(Object.fromEntries(current));
  const written: string[] = [];
  for (const b of binaries) {
    const abs = safePath(root, b.rel);
    if (fs.existsSync(abs) && fs.readFileSync(abs).equals(b.content)) continue;
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    writeAll(root, watcher, new Map([[b.rel, b.content]]), author);
    written.push(b.rel);
  }
  const out = commit(root, watcher, current, patches, author);
  return written.length ? { ...out, changed: [...new Set([...out.changed, ...written])].sort() } : out;
}
