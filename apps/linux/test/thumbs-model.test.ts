import { describe, expect, it } from 'vitest';
import { SpineSnapshot } from '@sage/app-core/inspector';
import type { Hold } from '@sage/app-core/talk-folder';
import { beatMenuItems } from '../src/main/thumbs/beat-menu.ts';
import { currentBeat, currentRelativeHold, locateBeat, nudgeLabel, primaryFamily, turnNote } from '../src/renderer/src/thumbs/inspector-model.ts';
import type { LastTurnView } from '../src/shared/state/claude.ts';

const spine = SpineSnapshot.parse(JSON.stringify({
  chapters: [
    { id: 'line', label: 'The line', beats: [{ id: 'title', label: 'Title', hold: 5 }, { id: 'years', label: 'Fifteen years' }] },
    { id: 'omt', label: 'One more thing', dark: true, beats: [{ id: 'end', label: 'End', notes: 'Bye' }] },
  ],
}));
const holds: Hold[] = [
  { index: 1, at: 5, label: 'Title', backup: false, chapter: 'line', beat: 'line.title' },
  { index: 2, at: 13.5, label: 'Fifteen years', backup: false, chapter: 'line', beat: 'line.years' },
  { index: 3, at: 20, label: 'End', backup: false, chapter: 'omt', beat: 'omt.end' },
  { index: 4, at: 25, label: 'Loose', backup: false },
];

describe('inspector model', () => {
  it('finds the beat of the hold the canvas is at', () => {
    // Act
    const cur = currentBeat(holds, 3, spine.chapters);

    // Assert
    expect(cur?.ref).toBe('omt.end');
    expect(cur?.chapter.id).toBe('omt');
    expect(cur?.beat.notes).toBe('Bye');
    expect([currentBeat(holds, 4, spine.chapters), currentBeat(holds, null, spine.chapters), locateBeat(null, 'line.title')]).toEqual([undefined, undefined, undefined]);
  });

  it('gives an explicit hold from talk.json and otherwise the laid-out one, marked Auto', () => {
    expect(currentRelativeHold(holds, 1, spine.chapters)).toEqual({ value: 5, auto: false });
    expect(currentRelativeHold(holds, 2, spine.chapters)).toEqual({ value: 8.5, auto: true });
    expect(currentRelativeHold(holds, 4, null)).toEqual({ value: 5, auto: true });
    expect(currentRelativeHold(holds, null, spine.chapters)).toBeUndefined();
  });

  it('labels nudges and font families like the Mac app', () => {
    expect([-0.5, -0.1, 0.1, 0.5].map(nudgeLabel)).toEqual(['-0.5', '-0.1', '+0.1', '+0.5']);
    expect([primaryFamily('"Manrope", system-ui, sans-serif'), primaryFamily(''), primaryFamily(" 'Inter Tight' ")]).toEqual(['Manrope', 'Font', 'Inter Tight']);
  });
});

describe('turnNote', () => {
  const turn: LastTurnView = {
    turn: 4, status: 'review', files: ['scenes/line.html'], beats: ['line.title'], excluded: [], reverted: [], conflicts: [],
    elements: [{ id: 'c5-new', beat: 'line.title', made: 'claude' }, { id: 'c5-eye', beat: 'line.title', made: 'app' }, { id: 'loose' }],
  };

  it('says Claude changed an element it made or one it did not, with the beat when known', () => {
    // Act
    const notes = ['c5-new', 'c5-eye', 'loose'].map((id) => turnNote(turn, id));

    // Assert
    expect(notes).toEqual([
      { turn: 4, kind: 'claudeMade', beat: 'line.title', text: 'Claude changed this element it made, in line.title, in its last turn.', ask: { id: 'c5-new', beat: 'line.title' } },
      { turn: 4, kind: 'changed', beat: 'line.title', text: 'Claude changed this element in line.title in its last turn.', ask: { id: 'c5-eye', beat: 'line.title' } },
      { turn: 4, kind: 'changed', text: 'Claude changed this element in its last turn.', ask: { id: 'loose' } },
    ]);
  });

  it('names an element Claude made without a beat', () => {
    const loose: LastTurnView = { ...turn, elements: [{ id: 'mine', made: 'claude' }] };
    expect(turnNote(loose, 'mine')?.text).toBe('Claude changed this element it made in its last turn.');
  });

  it('shows no note for an element the turn left alone or a turn no longer under review', () => {
    expect(turnNote(turn, 'other')).toBeUndefined();
    expect(turnNote(null, 'c5-eye')).toBeUndefined();
    expect(turnNote({ ...turn, status: 'accepted' }, 'c5-eye')).toBeUndefined();
    expect(turnNote({ ...turn, status: 'reverted' }, 'c5-new')).toBeUndefined();
  });

  it('shows no note for an element whose scene file was already reverted', () => {
    // Arrange
    const chapters = SpineSnapshot.parse(JSON.stringify({
      chapters: [
        { id: 'a', label: 'A', scene: 'scenes/a.html', beats: [{ id: 'one', label: 'One' }] },
        { id: 'b', label: 'B', scene: 'scenes/b.html', beats: [{ id: 'two', label: 'Two' }] },
      ],
    })).chapters;
    const partial: LastTurnView = {
      ...turn, files: ['scenes/a.html', 'scenes/b.html'], reverted: ['scenes/a.html'],
      elements: [{ id: 'a-title', beat: 'a.one' }, { id: 'b-title', beat: 'b.two' }],
    };

    // Act / Assert
    expect(turnNote(partial, 'a-title', chapters)).toBeUndefined();
    expect(turnNote(partial, 'b-title', chapters)?.beat).toBe('b.two');
  });

  it('drops a beat Ask Claude cannot send and an id it cannot name', () => {
    // Arrange
    const odd: LastTurnView = { ...turn, elements: [{ id: 'c5-eye', beat: '' }, { id: 'a b', beat: 'x'.repeat(513) }] };

    // Act
    const empty = turnNote(odd, 'c5-eye');
    const long = turnNote(odd, 'a b');

    // Assert
    expect(empty).toEqual({ turn: 4, kind: 'changed', text: 'Claude changed this element in its last turn.', ask: { id: 'c5-eye' } });
    expect(long?.beat).toBeUndefined();
    expect(long?.ask).toEqual({});
  });
});

describe('beatMenuItems', () => {
  it('offers insert, duplicate, move and delete as edit ops, disabling moves past the chapter edge', () => {
    // Act
    const items = beatMenuItems(holds[0]!, spine, true);

    // Assert
    const actions = items.flatMap((i) => (i.kind === 'action' ? [[i.label, i.op?.op ?? null]] : []));
    expect(actions).toEqual([
      ['Insert Empty Beat After', 'insertBeat'], ['Duplicate Beat', 'duplicateBeat'],
      ['Move Up', null], ['Move Down', 'moveBeat'], ['Delete Beat', 'deleteBeat'],
    ]);
    expect(items.filter((i) => i.kind === 'separator')).toHaveLength(2);
    const dup = items[1]!;
    expect(dup.kind === 'action' && dup.op).toEqual({ op: 'duplicateBeat', args: { ref: 'line.title', newId: 'title-2', label: 'Title (copy)' } });
  });

  it('explains why there is nothing to do on a read-only talk or a hold without a beat', () => {
    expect(beatMenuItems(holds[0]!, spine, false)).toEqual([{ kind: 'info', label: 'Read-only talk' }]);
    expect(beatMenuItems(holds[3]!, spine, true)).toEqual([{ kind: 'info', label: 'This hold has no beat in talk.json' }]);
  });
});
