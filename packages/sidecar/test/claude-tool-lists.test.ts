// The drift guard between the app tools that write and the two lists that make the canvas follow
// them: SPINE_TOOLS (the translator reads the beat from the result) and app-core's EDITING_TOOLS
// (the chat follows and badges the beat). The sidecar does not depend on app-core, so its
// EDITING_TOOLS literal is read as text. A write tool missing from either list edits silently.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { talkTools, type TalkTool, type ToolContext } from '../src/claude/tools.ts';
import { SPINE_TOOLS, spineToolBeat } from '../src/claude/translate.ts';
import { REPO_ROOT } from './helpers.ts';

const CHAT = path.join(REPO_ROOT, 'packages/app-core/src/claude-chat.ts');

/** The names in the `EDITING_TOOLS ... = new Set([...])` literal of claude-chat.ts. */
function editingTools(): ReadonlySet<string> {
  const m = /export const EDITING_TOOLS\b[^=]*=\s*new Set\(\[([^\]]*)\]\)/.exec(fs.readFileSync(CHAT, 'utf8'));
  if (!m) throw new Error(`no EDITING_TOOLS Set literal in ${CHAT}`);
  return new Set([...m[1]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!));
}

/** Each write tool that is missing from SPINE_TOOLS or EDITING_TOOLS, as one problem line. */
function drift(tools: readonly TalkTool[], spine: ReadonlySet<string>, editing: ReadonlySet<string>): string[] {
  return tools.filter((t) => t.writes).flatMap((t) => [
    ...(spine.has(t.name) ? [] : [`${t.name} is not in SPINE_TOOLS (translate.ts)`]),
    ...(editing.has(t.name) ? [] : [`${t.name} is not in EDITING_TOOLS (app-core claude-chat.ts)`]),
  ]);
}

// The handlers never run here, so the context is only a shape.
const tools = talkTools({ talkRoot: '/nowhere' } as unknown as ToolContext);

describe('write-tool drift guard', () => {
  it('marks the spine tools as writes and finds them in both lists', () => {
    const writers = tools.filter((t) => t.writes).map((t) => t.name);
    expect(writers).toEqual(expect.arrayContaining(['talk_insert_beat', 'talk_set_notes']));
    expect(drift(tools, SPINE_TOOLS, editingTools())).toEqual([]);
  });

  it('fails for a write tool missing from a list', () => {
    const fake: TalkTool = { name: 'talk_fake_write', description: '', shape: {}, writes: true, handler: async () => ({ content: [] }) };
    const inSpineOnly = new Set([...SPINE_TOOLS, fake.name]);
    expect(drift([...tools, fake], inSpineOnly, editingTools())).toEqual(['talk_fake_write is not in EDITING_TOOLS (app-core claude-chat.ts)']);
    expect(drift([...tools, fake], SPINE_TOOLS, editingTools())).toHaveLength(2);
  });

  it('ignores tools that only read', () => {
    const reader: TalkTool = { name: 'talk_fake_read', description: '', shape: {}, handler: async () => ({ content: [] }) };
    expect(drift([reader], new Set(), new Set())).toEqual([]);
  });
});

describe('spineToolBeat', () => {
  it('reads the spine tool heads', () => {
    expect(spineToolBeat('Inserted beat results.numbers ("Numbers") at position 2 of chapter results.')).toBe('results.numbers');
    expect(spineToolBeat('Set the notes of intro.hook ("Hook", hold 3).')).toBe('intro.hook');
  });

  it('reads the element tool form "at beat <chapter.beat>"', () => {
    expect(spineToolBeat('Inserted #c5-box into scenes/c5.html at beat tools.d4c.\nChanged: scenes/c5.html.')).toBe('tools.d4c');
    expect(spineToolBeat('Deleted #c5-box at beat tools.d4c; no JS refs remain.')).toBe('tools.d4c');
  });

  it('finds no beat in other results or past the head line', () => {
    expect(spineToolBeat('Changed: nothing.')).toBeUndefined();
    expect(spineToolBeat('Deleted #c5-box.\nsomething at beat tools.d4c')).toBeUndefined();
    expect(spineToolBeat('Inserted #x at beat lonely')).toBeUndefined();
  });
});
