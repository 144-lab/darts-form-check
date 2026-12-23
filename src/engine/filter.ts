import type { FrameSample } from './types';
import { POSE } from './types';

// One Euro filter + visibility-weighted outlier rejection for arm joints.
// A landmark that jumps an unrealistic distance in one sample (relative
// to torso length) with low visibility is held at its filtered position.
const ARM = [POSE.leftShoulder, POSE.leftElbow, POSE.leftWrist,
  POSE.rightShoulder, POSE.rightElbow, POSE.rightWrist];

class OneEuro {
  private xPrev: number | null = null;
  private dxPrev = 0;
  private tPrev = 0;
  constructor(private minCutoff = 1.2, private beta = 0.6, private dCutoff = 1.0) {}
  private alpha(cutoff: number, dt: number) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / Math.max(dt, 1e-3));
  }
  filter(x: number, t: number): number {
    if (this.xPrev == null) { this.xPrev = x; this.tPrev = t; return x; }
    const dt = Math.max(1e-3, t - this.tPrev);
    const dx = (x - this.xPrev) / dt;
    const aD = this.alpha(this.dCutoff, dt);
    const dxHat = aD * dx + (1 - aD) * this.dxPrev;
    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = this.alpha(cutoff, dt);
    const xHat = a * x + (1 - a) * this.xPrev;
    this.xPrev = xHat; this.dxPrev = dxHat; this.tPrev = t;
    return xHat;
  }
}

export function filterArmOutliers(frames: FrameSample[]): FrameSample[] {
  const filters = new Map<string, OneEuro>();
  const prev = new Map<number, { x: number; y: number; t: number }>();
  return frames.map((f) => {
    if (!f.pose || f.excluded) return f;
    const pose = f.pose.map((lm) => ({ ...lm }));
    const torso = Math.hypot(
      pose[POSE.leftShoulder].x - pose[POSE.leftHip].x,
      pose[POSE.leftShoulder].y - pose[POSE.leftHip].y) || 0.2;
    for (const i of ARM) {
      const lm = pose[i];
      const vis = lm.visibility ?? 1;
      const p = prev.get(i);
      let { x, y } = lm;
      if (p && f.t > p.t) {
        const jump = Math.hypot(x - p.x, y - p.y);
        const maxJump = torso * 1.2; // per sample; release is fast but bounded
        if (jump > maxJump && vis < 0.7) {
          // Unrealistic low-visibility jump: clamp toward previous point.
          const k = maxJump / jump;
          x = p.x + (x - p.x) * k; y = p.y + (y - p.y) * k;
        }
      }
      const fx = filters.get(`${i}x`) ?? new OneEuro();
      const fy = filters.get(`${i}y`) ?? new OneEuro();
      filters.set(`${i}x`, fx); filters.set(`${i}y`, fy);
      // Low visibility -> stronger smoothing via blending with filtered value.
      const ox = fx.filter(x, f.t), oy = fy.filter(y, f.t);
      const w = 0.35 + 0.65 * Math.min(1, vis);
      pose[i] = { ...lm, x: w * x + (1 - w) * ox, y: w * y + (1 - w) * oy };
      prev.set(i, { x: pose[i].x, y: pose[i].y, t: f.t });
    }
    return { ...f, pose };
  });
}

/** Expand an ROI by a fraction of its size on each side (inference padding). */
export function padRoi<T extends { x0: number; y0: number; x1: number; y1: number }>(roi: T, frac = 0.15): T {
  const w = roi.x1 - roi.x0, h = roi.y1 - roi.y0;
  return { ...roi,
    x0: Math.max(0, roi.x0 - w * frac), y0: Math.max(0, roi.y0 - h * frac),
    x1: Math.min(1, roi.x1 + w * frac), y1: Math.min(1, roi.y1 + h * frac) };
}
