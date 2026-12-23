import { describe, expect, it } from 'vitest';
import { playAction, shouldStopAtEnd } from './playback';
describe('playback', () => {
  it('restarts from end even if playing state is stale', () => {
    expect(playAction(true, 10, 5, 10)).toBe('restart');
    expect(playAction(true, 4, 5, 10)).toBe('restart');
    expect(playAction(true, 7, 5, 10)).toBe('play');
    expect(playAction(false, 7, 5, 10)).toBe('pause');
  });
  it('does not stop during restart seek', () => {
    expect(shouldStopAtEnd(10, 10, true, false)).toBe(false);
    expect(shouldStopAtEnd(10, 10, false, true)).toBe(false);
    expect(shouldStopAtEnd(10, 10, false, false)).toBe(true);
  });
});
