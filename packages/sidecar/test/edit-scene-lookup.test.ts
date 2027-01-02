// computeEdit finds the scenes of many deleteSvgParts keys with one parse of each scene file,
// not one per key: sceneElements is wrapped to count the parses the sidecar makes.
import { describe, expect, it, vi } from 'vitest';
import * as core from '@sage/core';
import { computeEdit } from '../src/edit.ts';
import { FIXTURE } from './helpers.ts';

vi.mock('@sage/core', async (orig) => {
  const m = await orig<typeof import('@sage/core')>();
  return { ...m, sceneElements: vi.fn(m.sceneElements) };
});

describe('deleteSvgParts scene lookup', () => {
  it('parses each scene file once for many keys', () => {
    const talk = core.loadTalk(FIXTURE);
    const files = new Set([talk.layers?.path, ...talk.chapters.map((c) => c.scene?.path), talk.publicChapter?.scene?.path].filter(Boolean));
    const keys = ['nl1', 'nl2', 'nl3', 'nl4', 'nl5'];
    const parse = vi.mocked(core.sceneElements);
    parse.mockClear();
    const r = computeEdit(talk, { op: 'deleteSvgParts', args: { keys } });
    expect(r.patches.length).toBeGreaterThan(0);
    expect(parse.mock.calls.length).toBeLessThanOrEqual(files.size);
  });
});
