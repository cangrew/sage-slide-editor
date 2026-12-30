import { describe, expect, it } from 'vitest';
import { captureRetrying } from '../src/main/platform/capture.ts';

describe('captureRetrying', () => {
  it('returns the first capture that succeeds', async () => {
    let calls = 0;
    const got = await captureRetrying(async () => { calls += 1; if (calls < 3) throw new Error('UnknownVizError'); return 'png'; }, 4, 1);
    expect(got).toBe('png');
    expect(calls).toBe(3);
  });

  it('rethrows the last error once every try failed', async () => {
    let calls = 0;
    await expect(captureRetrying(async () => { calls += 1; throw new Error(`fail ${calls}`); }, 3, 1)).rejects.toThrow('fail 3');
    expect(calls).toBe(3);
  });
});
