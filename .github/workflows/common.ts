import { dist, jointAngleDeg, lineAngleDeg, midpoint } from '../geometry';
import { POSE, type FrameSample, type Handedness, type Landmark } from '../types';

export const idx = (h: Handedness) => h === 'right'
  ? { wrist: POSE.rightWrist, elbow: POSE.rightElbow, shoulder: POSE.rightShoulder }
  : { wrist: POSE.leftWrist, elbow: POSE.leftElbow, shoulder: POSE.leftShoulder };

export function nearestFrame(frames: FrameSample[], t: number): FrameSample | null {
  let best: FrameSample | null = null, bd = Infinity;
  for (const f of frames) {
    if (!f.pose || f.excluded) continue;
    const d = Math.abs(f.t - t);
    if (d < bd) { bd = d; best = f; }
  }
  return best;
}
export const shoulderTilt = (p: Landmark[]) => lineAngleDeg(p[POSE.leftShoulder], p[POSE.rightShoulder]);
export const torsoLean = (p: Landmark[]) => {
  const s = midpoint(p[POSE.leftShoulder], p[POSE.rightShoulder]);
  const h = midpoint(p[POSE.leftHip], p[POSE.rightHip]);
  return lineAngleDeg(h, s) + 90; // deviation from vertical, signed
};
export const elbowAngle = (p: Landmark[], h: Handedness) => {
  const i = idx(h);
  return jointAngleDeg(p[i.shoulder], p[i.elbow], p[i.wrist]);
};
export const forearmAngle = (p: Landmark[], h: Handedness) => {
  const i = idx(h);
  return lineAngleDeg(p[i.elbow], p[i.wrist]);
};
export function rangeOf(values: number[]): number {
  return values.length ? Math.max(...values) - Math.min(...values) : 0;
}
export function series(frames: FrameSample[], fn: (p: Landmark[]) => number): number[] {
  return frames.filter((f) => f.pose && !f.excluded).map((f) => fn(f.pose!));
}
export { dist };
