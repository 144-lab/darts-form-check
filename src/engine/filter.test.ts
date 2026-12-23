import { describe, expect, it } from 'vitest';
import { filterArmOutliers, padRoi } from './filter';
import { POSE, type FrameSample, type Landmark } from './types';

const base = (): Landmark[] => Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 1 }));
describe('filter', () => {
  it('clamps unrealistic low-visibility wrist jump', () => {
    const mk = (t: number, x: number, vis: number): FrameSample => {
      const pose = base();
      pose[POSE.leftShoulder] = { x: 0.45, y: 0.3, visibility: 1 };
      pose[POSE.leftHip] = { x: 0.45, y: 0.55, visibility: 1 };
      pose[POSE.rightWrist] = { x, y: 0.3, visibility: vis };
      return { t, pose };
    };
    const out = filterArmOutliers([mk(0, 0.6, 1), mk(0.08, 0.99, 0.2)]);
    expect(out[1].pose![POSE.rightWrist].x).toBeLessThan(0.95);
  });
  it('pads roi within frame', () => {
    expect(padRoi({ x0: 0.5, y0: 0, x1: 1, y1: 0.8 }, 0.15).x0).toBeCloseTo(0.425);
    expect(padRoi({ x0: 0.5, y0: 0, x1: 1, y1: 0.8 }, 0.15).x1).toBe(1);
  });
});
