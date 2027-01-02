// edit-guards.ts: checks an edit against what the film does with the talk, before it is written.
//
// guardMotionTargets records the motion before and after an edit that adds or removes a wrapper
// element (groupElements, ungroupElement) and refuses it when any motion call would select other
// elements than it does now: a selector such as `#c4 > .needg` stops matching members moved into
// a wrapper. It compares, call by call, the targets in order: each one's id, or a mark for a
// target without an id (its key moves with the tree, so only its place is stable). Order matters
// because a stagger plays in target order. When the spine has a public block it also compares the
// public cut, whose motion and scene only the published film plays. A script that cannot run
// headless records none of its calls, so the guard refuses rather than pass on what it cannot see.
// It runs whoever the author is, so Claude's talk_edit is held to the same rule as the GUI.
import path from 'node:path';
import { applyPatches, loadTalkFrom, memoryHost, recordTalk, talkFiles, type Edit, type LoadedTalk, type Recording } from '@sage/core';
import { ErrorCode, RpcError } from './protocol.ts';

/** What one motion call selects, in target order: each target's id, or ANONYMOUS when it has none. */
type Selection = string[];
const ANONYMOUS = '';
/** At most this many call keys are named in a refusal. */
const MAX_LISTED = 5;

/** Each call's selection, keyed by cut, beat and the call's position in that beat. */
function selections(rec: Recording, cut = ''): Map<string, Selection> {
  const out = new Map<string, Selection>();
  for (const b of rec.beats.values()) {
    b.calls.forEach((c, i) => {
      out.set(`${cut}${b.id}#${i} ${c.method}`, c.targets.map((t) => rec.elements[t]?.id || ANONYMOUS));
    });
  }
  return out;
}

/** The talk as it would load once the edit's patches are applied, read from memory. */
function editedTalk(talk: LoadedTalk, edit: Edit): LoadedTalk {
  // memoryHost reads normalized paths, and a spine may name a file as `./scenes/x.html`.
  const files: Record<string, string> = Object.fromEntries(talkFiles(talk).map((f) => [path.posix.normalize(f.path), f.text]));
  for (const f of new Set(edit.patches.map((p) => p.file))) {
    const key = path.posix.normalize(f);
    const text = files[key];
    if (text === undefined) throw new RpcError(ErrorCode.EditFailed, `${f} is not a source file of this talk`, { code: 'no-file' });
    files[key] = applyPatches(text, edit.patches, f);
  }
  return loadTalkFrom(memoryHost(files), talk.dir);
}

const refuse = (code: string, message: string): never => { throw new RpcError(ErrorCode.EditFailed, message, { code }); };

/** `keys` joined, naming at most MAX_LISTED of them. */
const listed = (keys: string[]): string =>
  keys.slice(0, MAX_LISTED).join(', ') + (keys.length > MAX_LISTED ? ` and ${keys.length - MAX_LISTED} more` : '');

/** Refuses when a script failed in `rec`: its calls are missing, so nothing about them can be compared. */
function verifiable(rec: Recording, when: string): Recording {
  const failed = [...new Set(rec.diagnostics.filter((d) => d.code === 'record-script-failed').map((d) => d.file ?? '?'))];
  if (failed.length) refuse('motion-unverifiable', `cannot check the motion ${when} this edit: ${listed(failed)} could not run headless`);
  return rec;
}

/** The private recording's selections, plus the public cut's (keys prefixed `public:`) when the spine has one. */
function cutSelections(talk: LoadedTalk, when: string): Map<string, Selection> {
  const priv = selections(verifiable(recordTalk(talk), when));
  if (!talk.spine?.public) return priv;
  return new Map([...priv, ...selections(verifiable(recordTalk(talk, { public: true }), when), 'public:')]);
}

/** The calls, in either recording, that select the element #id. */
function callsSelecting(id: string, ...maps: Map<string, Selection>[]): string[] {
  return [...new Set(maps.flatMap((m) => [...m].filter(([, s]) => s.includes(id)).map(([k]) => k)))];
}

/**
 * Refuses `edit` when it changes what any motion call selects. `wrapper` is the id of the
 * element the edit creates or removes; a call that selects it is reported as wrapper-referenced.
 */
export function guardMotionTargets(talk: LoadedTalk, edit: Edit, wrapper: string): void {
  if (!edit.patches.length) return;
  const before = cutSelections(talk, 'before');
  const after = cutSelections(editedTalk(talk, edit), 'after');
  const onWrapper = callsSelecting(wrapper, before, after);
  if (onWrapper.length) refuse('wrapper-referenced', `the motion selects #${wrapper} (${listed(onWrapper)}); edit the motion first`);
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter((k) => {
    const a = before.get(k), b = after.get(k);
    return !a || !b || a.length !== b.length || a.some((t, i) => t !== b[i]);
  });
  if (changed.length) refuse('motion-selection-changed', `this would change what the motion selects (${listed(changed)}); edit the motion first`);
}
