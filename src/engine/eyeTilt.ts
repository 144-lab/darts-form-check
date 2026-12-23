import { dist, lineAngleDeg, median, percentile } from './geometry';
import { POSE, type FrameSample, type Handedness, type PhaseTimes } from './types';

export interface EyeTiltPoint {
  t: number; tiltDeg: number | null;
  occluded: boolean; interpolated: boolean;
}
export interface EyeTiltResult {
  source: 'face' | 'pose' | 'none';
  estimate: boolean;
  points: EyeTiltPoint[];
  phaseValues: Record<'setup' | 'takeback' | 'release' | 'follow', number | null>;
  phaseOccluded: Record<string, boolean>;
  rangeDeg: number | null;
  p5p95Deg: number | null;
}

/** Decide the single eye source for the whole video (never mix Face/Pose).
 *  Face only if median inter-eye distance >= 25px and face validity is decent. */
export function decideEyeSource(frames: FrameSample[]): 'face' | 'pose' | 'none' {
  const withEyes = frames.filter((f) => f.eyes && !f.excluded);
  if (!withEyes.length) return frames.some((f) => f.pose) ? 'pose' : 'none';
  const faceFrames = withEyes.filter((f) => f.eyes!.source === 'face');
  const medDist = median(faceFrames.map((f) => f.eyes!.distancePx));
  const faceRate = faceFrames.length / Math.max(1, frames.filter((f) => !f.excluded).length);
  if (faceFrames.length && medDist >= 25 && faceRate >= 0.3) return 'face';
  return 'pose';
}

function rawTilt(f: FrameSample, source: 'face' | 'pose'): number | null {
  if (source === 'face') {
    if (!f.eyes || f.eyes.source !== 'face') return null;
    return f.eyes.faceLine?.rollDeg ?? lineAngleDeg(f.eyes.left, f.eyes.right);
  }
  if (!f.pose) return null;
  return lineAngleDeg(f.pose[POSE.leftEye], f.pose[POSE.rightEye]);
}

function isOccluded(f: FrameSample, handedness: Handedness): boolean {
  if (!f.pose) return false;
  const wrist = f.pose[handedness === 'right' ? POSE.rightWrist : POSE.leftWrist];
  const le = f.eyes?.left ?? f.pose[POSE.leftEye];
  const re = f.eyes?.right ?? f.pose[POSE.rightEye];
  const eyeDist = Math.max(1e-6, dist(le, re));
  if (dist(wrist, le) < 0.6 * eyeDist || dist(wrist, re) < 0.6 * eyeDist) return true;
  const faceBox = {
    x0: Math.min(le.x, re.x) - eyeDist * 0.7, x1: Math.max(le.x, re.x) + eyeDist * 0.7,
    y0: Math.min(le.y, re.y) - eyeDist * 0.9, y1: Math.max(le.y, re.y) + eyeDist * 1.1,
  };
  return wrist.x >= faceBox.x0 && wrist.x <= faceBox.x1 && wrist.y >= faceBox.y0 && wrist.y <= faceBox.y1;
}

export function analyzeEyeTilt(
  frames: FrameSample[], phases: PhaseTimes, handedness: Handedness,
): EyeTiltResult {
  const source = decideEyeSource(frames);
  const usable = frames.filter((f) => !f.excluded);
  const points: EyeTiltPoint[] = usable.map((f) => ({
    t: f.t,
    tiltDeg: source === 'none' ? null : rawTilt(f, source),
    occluded: isOccluded(f, handedness),
    interpolated: false,
  }));
  // Outlier rejection: occluded, single-eye jump, >25deg/s spike.
  for (let i = 0; i < points.length; i++) {
    if (points[i].occluded) { points[i].tiltDeg = null; continue; }
    if (i > 0 && points[i].tiltDeg != null && points[i - 1].tiltDeg != null) {
      const dt = points[i].t - points[i - 1].t;
      if (dt > 0 && Math.abs(points[i].tiltDeg! - points[i - 1].tiltDeg!) / dt > 25) {
        points[i].occluded = true; points[i].tiltDeg = null;
      }
    }
  }
  // Linear interpolation over gaps <= 0.3s; longer gaps stay null (unmeasurable).
  let i = 0;
  while (i < points.length) {
    if (points[i].tiltDeg != null) { i++; continue; }
    let j = i;
    while (j < points.length && points[j].tiltDeg == null) j++;
    const prev = i > 0 ? points[i - 1] : null;
    const next = j < points.length ? points[j] : null;
    if (prev && next && next.t - prev.t <= 0.3 + 1e-9) {
      for (let k = i; k < j; k++) {
        const a = (points[k].t - prev.t) / (next.t - prev.t);
        points[k].tiltDeg = prev.tiltDeg! + (next.tiltDeg! - prev.tiltDeg!) * a;
        points[k].interpolated = true;
      }
    }
    i = j;
  }
  const phaseValue = (t: number) => {
    const near = points
      .map((p, idx) => ({ p, idx }))
      .filter(({ p }) => Math.abs(p.t - t) <= 0.25);
    // +/-2 frames around nearest index
    let nearest = 0, best = Infinity;
    points.forEach((p, idx) => { const d = Math.abs(p.t - t); if (d < best) { best = d; nearest = idx; } });
    const window = points.slice(Math.max(0, nearest - 2), nearest + 3)
      .filter((p) => p.tiltDeg != null).map((p) => p.tiltDeg!);
    const occludedNear = near.some(({ p }) => p.occluded) ||
      points.slice(Math.max(0, nearest - 2), nearest + 3).some((p) => p.occluded);
    // Unmeasurable if nearest point is null due to long occlusion.
    if (points[nearest] && points[nearest].tiltDeg == null) return { value: null, occluded: true };
    return { value: window.length ? median(window) : null, occluded: occludedNear };
  };
  const pv = {
    setup: phaseValue(phases.setup), takeback: phaseValue(phases.takeback),
    release: phaseValue(phases.release), follow: phaseValue(phases.follow),
  };
  const vals = points.filter((p) => p.tiltDeg != null && !p.interpolated).map((p) => p.tiltDeg!);
  return {
    source,
    estimate: source !== 'face',
    points,
    phaseValues: {
      setup: pv.setup.value, takeback: pv.takeback.value,
      release: pv.release.value, follow: pv.follow.value,
    },
    phaseOccluded: {
      setup: pv.setup.occluded, takeback: pv.takeback.occluded,
      release: pv.release.occluded, follow: pv.follow.occluded,
    },
    rangeDeg: vals.length ? Math.max(...vals) - Math.min(...vals) : null,
    p5p95Deg: vals.length ? percentile(vals, 95) - percentile(vals, 5) : null,
  };
}
