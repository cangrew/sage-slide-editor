// The build feature: its commands' schemas and the controller's gate.
import { describe, expect, it } from 'vitest';
import { commandSchema } from '../src/shared/commands.ts';
import { initialState, type AppState } from '../src/shared/state.ts';
import { Store } from '../src/main/state/store.ts';
import { SpineSnapshot } from '@sage/app-core/inspector';
import type { EditOp } from '@sage/app-core/edit-protocol';
import { BuildController, LOCKED_TIMING_STATUS, PLAYING_STATUS, planTiming } from '../src/main/build/controller.ts';
import { motionTimingLock } from '../src/main/build/install.ts';
import { cuesResultSchema } from '@sage/app-core/cues-protocol';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function spineWith(a: unknown, b: unknown = []): SpineSnapshot {
  const beats = [{ id: 'a', label: 'A', builds: a }, { id: 'b', label: 'B', builds: b }];
  return SpineSnapshot.parse(JSON.stringify({ chapters: [{ id: 'c1', label: 'One', beats }] }));
}

const KNOWN = new Map([['fly-in', 'entrance'], ['fly-out', 'exit']] as const);

function setup(editable = true, spine = spineWith([])) {
  const store = new Store<AppState>(initialState);
  const gate = { editable, locked: false };
  const applied: EditOp[] = [];
  const ctl = new BuildController({
    store, editable: () => gate.editable, spine: () => spine, timingLocked: () => gate.locked, known: () => KNOWN,
    apply: async (op) => { applied.push(op); return {} as never; },
  });
  return { store, gate, ctl, applied };
}

describe('build commands', () => {
  it.each([
    { type: 'build.insert', kind: 'text' },
    { type: 'build.insert', kind: 'arrow' },
    { type: 'build.delete' },
    { type: 'build.duplicate' },
    { type: 'build.arrange', to: 'front' },
    { type: 'build.arrange', to: 'backward' },
    { type: 'build.insertImage' },
    { type: 'build.replaceImage' },
    { type: 'edit.cut' },
    { type: 'edit.copy' },
    { type: 'edit.paste' },
  ])('accepts $type', (cmd) => {
    // Act
    const parsed = commandSchema.safeParse(cmd);
    // Assert
    expect(parsed.success).toBe(true);
  });

  it.each([
    { type: 'build.timing', id: 'x', appears: { beat: 'c1.b', t: 0.5, preset: 'fly-in' }, leaves: 'never' },
    { type: 'build.timing', id: 'x', leaves: { beat: 'c1.b', dur: null } },
  ])('accepts timing %j', (cmd) => {
    expect(commandSchema.safeParse(cmd).success).toBe(true);
  });

  it.each([
    { type: 'build.insert' },
    { type: 'build.timing', id: 'x', appears: 'never' },
    { type: 'build.insert', kind: 'image' },
    { type: 'build.insert', kind: 'script' },
    { type: 'build.arrange', to: 'sideways' },
    { type: 'build.arrange', to: { index: 2 } },
  ])('rejects %j', (cmd) => {
    // Act
    const parsed = commandSchema.safeParse(cmd);
    // Assert
    expect(parsed.success).toBe(false);
  });
});

describe('BuildController', () => {
  it('refuses while the film is playing and says why', () => {
    // Arrange: the talk is editable, so only playback blocks.
    const { store, ctl } = setup(true);
    store.patch('playback', { playing: true });
    // Act
    const ready = ctl.ready();
    // Assert
    expect(ready).toBe(false);
    expect(store.state.status).toBe('Pause the film to insert or change objects.');
  });

  it('refuses when the talk cannot be edited', () => {
    // Arrange
    const { store, ctl } = setup(false);
    // Act
    const ready = ctl.ready();
    // Assert
    expect(ready).toBe(false);
    expect(store.state.status).toBe('Objects can be changed only on a paused, editable talk.');
  });

  it('is ready on a paused editable talk and leaves the status alone', () => {
    // Arrange
    const { store, ctl } = setup(true);
    // Act
    const ready = ctl.ready();
    // Assert
    expect(ready).toBe(true);
    expect(store.state.status).toBeNull();
  });

  it('refuses every action while playing', async () => {
    // Arrange: the talk is editable, so only playback blocks.
    const { store, ctl } = setup(true);
    store.patch('playback', { playing: true });
    const actions = [
      () => ctl.insert('box'), () => ctl.delete(), () => ctl.duplicate(),
      () => ctl.arrange('front'), () => ctl.insertImage(), () => ctl.replaceImage(),
      () => ctl.cut(), () => ctl.copy(), () => ctl.paste(),
    ];
    for (const action of actions) {
      store.set('status', null);
      // Act
      const result = await action();
      // Assert
      expect(result).toBe(false);
      expect(store.state.status).toBe(PLAYING_STATUS);
    }
  });
});

describe('BuildController.timing', () => {
  const entrance = { sel: '#x', effect: 'in', t: 0.5 };
  const exit = { sel: '#x', effect: 'out', t: 2 };

  it('moves the entrance between beats as one batch', async () => {
    // Arrange
    const { ctl, applied } = setup(true, spineWith([entrance, { sel: '#y', effect: 'in', t: 0 }], []));
    // Act
    const ok = await ctl.timing({ id: 'x', appears: { beat: 'c1.b' } });
    // Assert
    expect(ok).toBe(true);
    expect(applied).toEqual([{
      op: 'batch', args: { title: 'Timing', ops: [
        { op: 'setBuilds', args: { ref: 'c1.a', builds: [{ sel: '#y', effect: 'in', t: 0 }] } },
        { op: 'setBuilds', args: { ref: 'c1.b', builds: [entrance] } },
      ] },
    }]);
  });

  it('Leaves Never removes the exit but keeps the entrance', async () => {
    // Arrange
    const { ctl, applied } = setup(true, spineWith([entrance, exit]));
    // Act
    await ctl.timing({ id: 'x', leaves: 'never' });
    // Assert
    expect(applied).toEqual([{ op: 'setBuilds', args: { ref: 'c1.a', builds: [entrance] } }]);
  });

  it('keeps t when the preset is swapped', async () => {
    // Arrange
    const { ctl, applied } = setup(true, spineWith([{ ...entrance, t: 1.5, x: -40 }]));
    // Act
    await ctl.timing({ id: 'x', appears: { preset: 'fly-in', params: { from: 'left' } } });
    // Assert
    expect(applied).toEqual([{
      op: 'setBuilds', args: { ref: 'c1.a', builds: [{ sel: '#x', t: 1.5, preset: 'fly-in', params: { from: 'left' } }] },
    }]);
  });

  it('refuses a locked element and says why', async () => {
    // Arrange
    const { store, gate, ctl, applied } = setup(true, spineWith([entrance]));
    gate.locked = true;
    // Act
    const ok = await ctl.timing({ id: 'x', appears: { t: 1 } });
    // Assert
    expect(ok).toBe(false);
    expect(applied).toEqual([]);
    expect(store.state.status).toBe(LOCKED_TIMING_STATUS);
  });

  it('refuses timing on #c5-eye, whose entrance the fixture talk\'s JS owns, with the installed lock', async () => {
    // Arrange: the real talk.cues rows in the motion slice, and the lock installBuild passes.
    const fixture = resolve(import.meta.dirname, '../../../tests/rpc/motion/talk.cues.response.json');
    const { cues } = cuesResultSchema.parse((JSON.parse(readFileSync(fixture, 'utf8')) as { result: unknown }).result);
    const store = new Store<AppState>(initialState);
    const applied: EditOp[] = [];
    const ctl = new BuildController({
      store, editable: () => true, spine: () => spineWith([{ sel: '#c5-eye', effect: 'in', t: 0 }]), known: () => KNOWN,
      timingLocked: motionTimingLock(store), apply: async (op) => { applied.push(op); return {} as never; },
    });
    const lock = motionTimingLock(store);
    // Act and Assert: locked before the rows load, then by the JS entrance; a build-only id stays free.
    expect(lock('c5-eye')).toBe(true);
    store.set('motion', { ...store.state.motion, cues, loaded: true });
    expect([lock('c5-eye'), lock('n1')]).toStrictEqual([true, false]);
    expect(await ctl.timing({ id: 'c5-eye', leaves: 'never' })).toBe(false);
    expect(applied).toEqual([]);
    expect(store.state.status).toBe(LOCKED_TIMING_STATUS);
  });

  it('finds a preset entrance again after the swap and moves it', async () => {
    // Arrange: the entrance is already a Fly In preset step.
    const flyIn = { sel: '#x', t: 1.5, preset: 'fly-in' };
    const { ctl, applied } = setup(true, spineWith([flyIn]));
    await ctl.timing({ id: 'x', appears: { beat: 'c1.b' } });
    // Assert: moved, not duplicated as a new effect step.
    expect(applied).toEqual([{
      op: 'batch', args: { title: 'Timing', ops: [
        { op: 'setBuilds', args: { ref: 'c1.a', builds: [] } },
        { op: 'setBuilds', args: { ref: 'c1.b', builds: [{ ...flyIn }] } },
      ] },
    }]);
  });

  it.each([
    { leaves: { preset: 'fly-in' } },
    { appears: { preset: 'fly-out' } },
    { appears: { preset: 'mystery' } },
  ])('refuses a preset of the wrong or unknown kind %j', async (side) => {
    const { store, ctl, applied } = setup(true, spineWith([entrance, exit]));
    const ok = await ctl.timing({ id: 'x', ...side });
    expect(ok).toBe(false);
    expect(applied).toEqual([]);
    expect(store.state.status).toMatch(/is not a known (entrance|exit) preset/);
  });

  it('does not add a second entrance beside a preset step of unknown kind', async () => {
    const { store, ctl, applied } = setup(true, spineWith([{ sel: '#x', t: 0, preset: 'mystery' }]));
    const ok = await ctl.timing({ id: 'x', appears: { beat: 'c1.b' } });
    expect(ok).toBe(false);
    expect(applied).toEqual([]);
    expect(store.state.status).toMatch(/unknown kind/);
  });

  it('edits timing in valid beats when another beat is malformed', async () => {
    // Arrange: beat b's builds are not a list.
    const { ctl, applied } = setup(true, spineWith([entrance, exit], { bad: true }));
    const moved = await ctl.timing({ id: 'x', appears: { t: 1 } });
    const never = await ctl.timing({ id: 'x', leaves: 'never' });
    expect([moved, never]).toEqual([true, true]);
    expect(applied).toEqual([
      { op: 'setBuilds', args: { ref: 'c1.a', builds: [{ ...entrance, t: 1 }, exit] } },
      { op: 'setBuilds', args: { ref: 'c1.a', builds: [entrance] } },
    ]);
  });
});

describe('BuildController.timing (second review)', () => {
  const entrance = { sel: '#x', effect: 'in', t: 0 };

  it.each([
    { name: 'an unknown preset exit', spine: () => spineWith([entrance, { sel: '#x', preset: 'mystery', t: 1 }]) },
    { name: 'a step of #x in a malformed beat', spine: () => spineWith([entrance], { sel: '#x', effect: 'out' }) },
  ])('refuses Leaves Never over $name and says why', async ({ spine }) => {
    // Arrange
    const { store, ctl, applied } = setup(true, spine());
    // Act
    const ok = await ctl.timing({ id: 'x', leaves: 'never' });
    // Assert
    expect(ok).toBe(false);
    expect(applied).toEqual([]);
    expect(store.state.status).toMatch(/unknown kind|not a list/);
  });

  it('plans the second of two overlapping calls after the first has applied', async () => {
    // Arrange: the first apply stays pending until released; each apply swaps in the written spine.
    const store = new Store<AppState>(initialState);
    let spine = spineWith([{ ...entrance, t: 0.5 }], []);
    const applied: EditOp[] = [];
    let release = (): void => undefined;
    const ctl = new BuildController({
      store, editable: () => true, spine: () => spine, known: () => KNOWN,
      apply: async (op) => {
        applied.push(op);
        if (applied.length === 1) await new Promise<void>((r) => { release = r; });
        const writes = op.op === 'batch' ? op.args.ops : [op];
        const builds = (ref: string) => {
          const w = writes.find((x) => x.op === 'setBuilds' && x.args.ref === ref);
          return w?.op === 'setBuilds' ? w.args.builds : spine.locate(ref)?.beat?.builds;
        };
        spine = spineWith(builds('c1.a'), builds('c1.b'));
        return {} as never;
      },
    });
    // Act
    const first = ctl.timing({ id: 'x', appears: { beat: 'c1.b' } });
    const second = ctl.timing({ id: 'x', appears: { t: 1 } });
    await Promise.resolve();
    release();
    await Promise.all([first, second]);
    // Assert: one entrance, in b, with the second call's t.
    expect(spine.locate('c1.a')?.beat?.builds).toEqual([]);
    expect(spine.locate('c1.b')?.beat?.builds).toEqual([{ ...entrance, t: 1 }]);
  });

  it('adds an in step at the named beat when there is no entrance', async () => {
    const { ctl, applied } = setup(true, spineWith([], []));
    expect(await ctl.timing({ id: 'x', appears: { beat: 'c1.b', t: 2 } })).toBe(true);
    expect(applied).toEqual([{ op: 'setBuilds', args: { ref: 'c1.b', builds: [{ sel: '#x', effect: 'in', start: 'beat', t: 2 }] } }]);
  });

  it('refuses without a beat when there is no entrance, or with a missing beat', async () => {
    const { store, ctl, applied } = setup(true, spineWith([], []));
    expect(await ctl.timing({ id: 'x', appears: { t: 1 } })).toBe(false);
    expect(store.state.status).toMatch(/has no entrance yet/);
    expect(await ctl.timing({ id: 'x', appears: { beat: 'c1.z' } })).toBe(false);
    expect(store.state.status).toMatch(/There is no beat c1.z/);
    expect(applied).toEqual([]);
  });

  it('changes appears and leaves in one batch over two beats', async () => {
    const { ctl, applied } = setup(true, spineWith([entrance], []));
    await ctl.timing({ id: 'x', appears: { t: 1 }, leaves: { beat: 'c1.b' } });
    expect(applied).toEqual([{
      op: 'batch', args: { title: 'Timing', ops: [
        { op: 'setBuilds', args: { ref: 'c1.a', builds: [{ ...entrance, t: 1 }] } },
        { op: 'setBuilds', args: { ref: 'c1.b', builds: [{ sel: '#x', effect: 'out', start: 'beat', t: 0 }] } },
      ] },
    }]);
  });

  it.each([
    { name: 'exit in an earlier beat', a: [entrance], b: [{ sel: '#y', effect: 'in', t: 0 }], args: { appears: { beat: 'c1.b' }, leaves: { beat: 'c1.a' } } },
    { name: 'an exit timed before the entrance in one beat', a: [entrance], b: [{ sel: '#x', effect: 'out', t: 1 }], args: { appears: { beat: 'c1.b', t: 5 } } },
  ])('refuses a plan where #x leaves before it appears ($name)', async ({ a, b, args }) => {
    const { store, ctl, applied } = setup(true, spineWith(a, b));
    expect(await ctl.timing({ id: 'x', ...args })).toBe(false);
    expect(applied).toEqual([]);
    expect(store.state.status).toMatch(/leave before it appears/);
  });

  it('names the side the user changed when refusing', async () => {
    const { store, ctl } = setup(true, spineWith([entrance], [{ sel: '#x', effect: 'out', t: 1 }]));
    await ctl.timing({ id: 'x', appears: { beat: 'c1.b', t: 5 } });
    expect(store.state.status).toMatch(/for Appears/);
  });

  it('moves the entrance into the exit beat when it still starts first', async () => {
    const exit = { sel: '#x', effect: 'out', start: 'beat', t: 3 };
    const { ctl, applied } = setup(true, spineWith([{ ...entrance, t: 0 }], [exit]));
    expect(await ctl.timing({ id: 'x', appears: { beat: 'c1.b' } })).toBe(true);
    expect(applied).toEqual([{
      op: 'batch', args: { title: 'Timing', ops: [
        { op: 'setBuilds', args: { ref: 'c1.a', builds: [] } },
        { op: 'setBuilds', args: { ref: 'c1.b', builds: [exit, { ...entrance, t: 0 }] } },
      ] },
    }]);
  });

  it.each(['x,#y', 'x y', '1x', ''])('rejects the element id %j', (id) => {
    expect(commandSchema.safeParse({ type: 'build.timing', id, leaves: 'never' }).success).toBe(false);
  });
});

describe('BuildController.timing (third review)', () => {
  it('moves the entrance into a beat whose exit starts after another step', async () => {
    // Arrange: the exit starts after #y ends, so the moved entrance at 0.5 s still plays first.
    const exit = { sel: '#x', effect: 'out', start: 'after' };
    const { ctl, applied } = setup(true, spineWith([{ sel: '#x', effect: 'in', t: 0.5 }], [{ sel: '#y', effect: 'in', t: 0 }, exit]));
    // Act
    const ok = await ctl.timing({ id: 'x', appears: { beat: 'c1.b' } });
    // Assert
    expect(ok).toBe(true);
    expect(applied).toHaveLength(1);
  });

  it('rejects params without a preset', () => {
    const parsed = commandSchema.safeParse({ type: 'build.timing', id: 'x', appears: { params: { from: 'right' } } });
    expect(parsed.success).toBe(false);
    expect(planTimingThrows({ appears: { params: { from: 'right' } } })).toMatch(/Choose a preset to set the entrance params/);
  });

  it('edits the timing of an element that already hides before it shows', async () => {
    // Arrange: a hide at beat a, then a show at beat b; a t change does not create the inversion.
    const { ctl, applied } = setup(true, spineWith([{ sel: '#x', effect: 'hide', t: 0 }], [{ sel: '#x', effect: 'show', t: 0 }]));
    // Act
    const ok = await ctl.timing({ id: 'x', appears: { t: 1 } });
    // Assert
    expect(ok).toBe(true);
    expect(applied).toEqual([{ op: 'setBuilds', args: { ref: 'c1.b', builds: [{ sel: '#x', effect: 'show', t: 1 }] } }]);
  });

  it('applies nothing when the builds come out unchanged', async () => {
    const { ctl, applied } = setup(true, spineWith([{ sel: '#x', effect: 'in', t: 0.5 }]));
    expect(await ctl.timing({ id: 'x', appears: { t: 0.5 } })).toBe(true);
    expect(applied).toEqual([]);
  });
});

describe('BuildController.timing (fourth review)', () => {
  it('refuses moving an after entrance behind the exit it would follow', async () => {
    // Arrange: the entrance starts after #y, so moved into b it starts after the exit at 0 s.
    const a = [{ sel: '#y', effect: 'in', t: 0 }, { sel: '#x', effect: 'in', start: 'after', t: 0 }];
    const { store, ctl, applied } = setup(true, spineWith(a, [{ sel: '#x', effect: 'out', t: 0 }]));
    // Act
    const ok = await ctl.timing({ id: 'x', appears: { beat: 'c1.b' } });
    // Assert
    expect(ok).toBe(false);
    expect(applied).toEqual([]);
    expect(store.state.status).toMatch(/leave before it appears/);
  });

  it('drops a dur of 0 when an effect is swapped to a preset', async () => {
    const { ctl, applied } = setup(true, spineWith([{ sel: '#x', effect: 'in', t: 0, dur: 0 }]));
    expect(await ctl.timing({ id: 'x', appears: { preset: 'fly-in' } })).toBe(true);
    expect(applied).toEqual([{ op: 'setBuilds', args: { ref: 'c1.a', builds: [{ sel: '#x', t: 0, preset: 'fly-in' }] } }]);
  });

  it('refuses a write over a beat holding an invalid step and names it', async () => {
    const { store, ctl, applied } = setup(true, spineWith([{ sel: '#x', effect: 'in', t: 0 }, { sel: '#y', effect: 'fade', t: 0 }]));
    expect(await ctl.timing({ id: 'x', appears: { t: 1 } })).toBe(false);
    expect(applied).toEqual([]);
    expect(store.state.status).toMatch(/Step 2 of beat c1.a is not valid/);
  });

  it('applies nothing when only the first step of the beat would be normalized', async () => {
    const a = [{ sel: '#y', effect: 'in', start: 'with' }, { sel: '#x', effect: 'in', t: 1, start: 'beat' }];
    const { ctl, applied } = setup(true, spineWith(a));
    expect(await ctl.timing({ id: 'x', appears: { t: 1 } })).toBe(true);
    expect(applied).toEqual([]);
  });
});

function planTimingThrows(args: Omit<Parameters<typeof planTiming>[1], 'id'>): string {
  const spine = spineWith([{ sel: '#x', preset: 'fly-in', t: 0, params: { from: 'left' } }]);
  try { planTiming(spine, { id: 'x', ...args }, KNOWN); } catch (e) { return (e as Error).message; }
  return 'no error';
}
