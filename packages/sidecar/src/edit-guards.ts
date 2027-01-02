// edit-guards.ts: checks an edit against what the film does with the talk, before it is written.
//
// guardMotionTargets records the motion before and after an edit that adds or removes a wrapper
// element (groupElements, ungroupElement) and refuses it when any motion call would select other
// elements than it does now: a selector such as `#c4 > .needg` stops matching members moved into
// a wrapper. It compares, call by call, the ids of the targets and the number of targets without
// an id (their keys move with the tree, so only their count is stable). When the spine has a
// public block it also compares the public cut, whose motion and scene only the published film
// plays. It runs whoever the author is, so Claude's talk_edit is held to the same rule as the GUI.
import { applyPatches, loadTalkFrom, memoryHost, recordTalk, talkFiles, type Edit, type LoadedTalk, type Recording } from '@sage/core';
import { ErrorCode, RpcError } from './protocol.ts';

/** What one motion call selects: its target ids (sorted) and its count of id-less targets. */
type Selection = { ids: string[]; anonymous: number };

/** Each call's selection, keyed by cut, beat and the call's position in that beat. */
function selections(rec: Recording, cut = ''): Map<string, Selection> {
  const out = new Map<string, Selection>();
  for (const b of rec.beats.values()) {
    b.calls.forEach((c, i) => {
      const els = c.targets.map((t) => rec.elements[t]);
      const ids = els.flatMap((e) => (e?.id ? [e.id] : [])).sort();
      out.set(`${cut}${b.id}#${i} ${c.method}`, { ids, anonymous: els.length - ids.length });
    });
  }
  return out;
}

/** The talk as it would load once the edit's patches are applied, read from memory. */
function editedTalk(talk: LoadedTalk, edit: Edit): LoadedTalk {
  const files: Record<string, string> = Object.fromEntries(talkFiles(talk).map((f) => [f.path, f.text]));
  for (const f of new Set(edit.patches.map((p) => p.file))) {
    const text = files[f];
    if (text === undefined) throw new RpcError(ErrorCode.EditFailed, `${f} is not a source file of this talk`, { code: 'no-file' });
    files[f] = applyPatches(text, edit.patches, f);
  }
  return loadTalkFrom(memoryHost(files), talk.dir);
}

/** The private recording's selections, plus the public cut's (keys prefixed `public:`) when the spine has one. */
function cutSelections(talk: LoadedTalk): Map<string, Selection> {
  const priv = selections(recordTalk(talk));
  if (!talk.spine?.public) return priv;
  return new Map([...priv, ...selections(recordTalk(talk, { public: true }), 'public:')]);
}

const refuse = (code: string, message: string): never => { throw new RpcError(ErrorCode.EditFailed, message, { code }); };

/** The calls, in either recording, that select the element #id. */
function callsSelecting(id: string, ...maps: Map<string, Selection>[]): string[] {
  return [...new Set(maps.flatMap((m) => [...m].filter(([, s]) => s.ids.includes(id)).map(([k]) => k)))];
}

/**
 * Refuses `edit` when it changes what any motion call selects. `wrapper` is the id of the
 * element the edit creates or removes; a call that selects it is reported as wrapper-referenced.
 */
export function guardMotionTargets(talk: LoadedTalk, edit: Edit, wrapper: string): void {
  if (!edit.patches.length) return;
  const before = cutSelections(talk);
  const after = cutSelections(editedTalk(talk, edit));
  const onWrapper = callsSelecting(wrapper, before, after);
  if (onWrapper.length) refuse('wrapper-referenced', `the motion selects #${wrapper} (${onWrapper.join(', ')}); edit the motion first`);
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter((k) => {
    const a = before.get(k), b = after.get(k);
    return !a || !b || a.anonymous !== b.anonymous || a.ids.join(' ') !== b.ids.join(' ');
  });
  if (changed.length) refuse('motion-selection-changed', `this would change what the motion selects (${changed.join(', ')}); edit the motion first`);
}
