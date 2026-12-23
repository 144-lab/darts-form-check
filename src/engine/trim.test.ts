import { describe, expect, it } from 'vitest';
import { adjustTrimEnd, clampTrimWidth, scrubSecondsPerWidth, slideTrim } from './trim';

describe('trim', () => {
  it('slides end preserving width', () => {
    expect(slideTrim(30, 10, 120)).toEqual([30, 40]);
    expect(slideTrim(115, 10, 120)).toEqual([110, 120]); // clamped at end
    expect(slideTrim(-5, 10, 120)).toEqual([0, 10]);
  });
  it('clamps width to 2-15s', () => {
    expect(clampTrimWidth(1, 120)).toBe(2);
    expect(clampTrimWidth(20, 120)).toBe(15);
    expect(slideTrim(0, 20, 120)).toEqual([0, 15]);
  });
  it('manual end adjust keeps 2-15s width', () => {
    expect(adjustTrimEnd(30, 31, 120)).toEqual([30, 32]);
    expect(adjustTrimEnd(30, 60, 120)).toEqual([30, 45]);
    expect(adjustTrimEnd(112, 130, 120)).toEqual([112, 120]);
  });
  it('scrub sensitivity scales with duration', () => {
    expect(scrubSecondsPerWidth(40)).toBe(15);
    expect(scrubSecondsPerWidth(240)).toBe(60);
    expect(scrubSecondsPerWidth(3600)).toBe(120);
  });
});
