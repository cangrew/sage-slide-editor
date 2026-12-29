import { describe, expect, it } from 'vitest';
import { memoryStore } from '../src/platform.ts';

describe('memoryStore', () => {
  it('gets, sets and removes without sharing its snapshot', () => {
    const s = memoryStore({ a: 1 });
    const before = s.snapshot();
    s.set('b', [1]);
    s.remove('a');
    expect(s.get('a')).toBeUndefined();
    expect(s.get('b')).toStrictEqual([1]);
    expect(before).toStrictEqual({ a: 1 });
  });
});
