import { describe, expect, it } from 'vitest';
import { cropAspect, mapToCrop, stageGeometry } from './zoom';

describe('zoom crop geometry', () => {
  const box = { x0: 0.5, y0: 0.25, x1: 1, y1: 0.75 };
  it('stage scales full video so crop fills player', () => {
    const g = stageGeometry(box);
    expect(g.widthPct).toBeCloseTo(200);
    expect(g.heightPct).toBeCloseTo(200);
    expect(g.leftPct).toBeCloseTo(-100);
    expect(g.topPct).toBeCloseTo(-50);
  });
  it('full box is identity', () => {
    expect(stageGeometry({ x0: 0, y0: 0, x1: 1, y1: 1 }))
      .toEqual({ widthPct: 100, heightPct: 100, leftPct: -0, topPct: -0 });
  });
  it('maps skeleton points into crop space', () => {
    expect(mapToCrop({ x: 0.5, y: 0.25 }, box)).toEqual({ x: 0, y: 0 });
    expect(mapToCrop({ x: 0.75, y: 0.5 }, box)).toEqual({ x: 0.5, y: 0.5 });
    expect(mapToCrop({ x: 1, y: 0.75 }, box)).toEqual({ x: 1, y: 1 });
  });
  it('crop aspect uses video pixel size', () => {
    // portrait 1080x2340, central strip half width / half height
    expect(cropAspect(box, 1080, 2340)).toBeCloseTo((0.5 * 1080) / (0.5 * 2340));
  });
});
