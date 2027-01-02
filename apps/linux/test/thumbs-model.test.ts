import { describe, expect, it } from 'vitest';
import { SpineSnapshot } from '@sage/app-core/inspector';
import type { Hold } from '@sage/app-core/talk-folder';
import { beatMenuItems } from '../src/main/thumbs/beat-menu.ts';
import type { LastTurnView } from '../src/shared/state/claude.ts';
import { beatChange as badge, claudeBeats, currentBeat, currentRelativeHold, locateBeat, nudgeLabel, primaryFamily } from '../src/renderer/src/thumbs/inspector-model.ts';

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

describe('navigator badges', () => {
  const turn = (status: LastTurnView['status'], more: Partial<LastTurnView> = {}): LastTurnView => ({
    turn: 3, status, files: ['scenes/line.html'], beats: ['line.title'], elements: [], excluded: [], reverted: [], conflicts: [], ...more,
  });
  const beatChange = (beat: string | undefined, last: LastTurnView | null, other: ReadonlySet<string>) =>
    badge(beat, claudeBeats(last, spine.chapters), other);

  it('claude wins over other', () => {
    // Arrange
    const other = new Set(['line.title', 'line.years']);

    // Act
    const marks = ['line.title', 'line.years', 'omt.end', undefined].map((b) => beatChange(b, turn('review'), other));

    // Assert
    expect(marks).toEqual(['claude', 'other', undefined, undefined]);
  });

  it('accepted shows none', () => {
    // Act
    const marks = (['accepted', 'reverted'] as const).map((st) => beatChange('line.title', turn(st), new Set()));

    // Assert
    expect(marks).toEqual([undefined, undefined]);
    expect(beatChange('line.title', turn('accepted'), new Set(['line.title']))).toBe('other');
    expect(beatChange('line.title', null, new Set())).toBeUndefined();
  });

  it('drops the beats only a reverted file touched', () => {
    // Arrange
    const partial = turn('review', {
      files: ['scenes/line.html', 'beats/omt.js'], beats: ['line.title', 'line.years', 'omt.end'], reverted: ['beats/omt.js'],
    });

    // Act
    const marks = claudeBeats(partial, spine.chapters);

    // Assert
    expect([...marks]).toEqual(['line.title', 'line.years']);
    expect([...claudeBeats({ ...partial, files: [...partial.files, 'talk.json'] }, spine.chapters)]).toEqual(partial.beats);
  });
});
