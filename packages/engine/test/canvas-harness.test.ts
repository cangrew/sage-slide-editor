// The harness exports its engine source path and synthetic stage so suites can derive their own pages.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SRC, SYNTHETIC } from './canvas-harness.ts';

describe('canvas harness exports', () => {
  it('points SRC at the engine sources and builds SYNTHETIC on them', () => {
    expect(fs.existsSync(path.join(SRC, 'canvas.js'))).toBe(true);
    expect(SYNTHETIC).toContain(path.join(SRC, 'talk.css'));
    expect(SYNTHETIC).toContain('<div id="a" style="');
    expect(SYNTHETIC).toContain('<script>');
  });
});
