import { POSE, type FrameSample, type Landmark } from './types';

/** Synthetic upper-body pose. Overrides by POSE index. */
export function makePose(over: Partial<Record<number, Partial<Landmark>>> = {}): Landmark[] {
  const base: [number, number][] = Array.from({ length: 33 }, () => [0.5, 0.5]);
  const set = (i: number, x: number, y: number) => { base[i] = [x, y]; };
  set(POSE.nose, 0.5, 0.18);
  set(POSE.leftEye, 0.47, 0.16); set(POSE.rightEye, 0.53, 0.16);
  set(POSE.leftEar, 0.44, 0.17); set(POSE.rightEar, 0.56, 0.17);
  set(POSE.leftShoulder, 0.38, 0.30); set(POSE.rightShoulder, 0.62, 0.30);
  set(POSE.leftElbow, 0.34, 0.48); set(POSE.rightElbow, 0.66, 0.42);
  set(POSE.leftWrist, 0.36, 0.62); set(POSE.rightWrist, 0.60, 0.28);
  set(POSE.leftHip, 0.43, 0.62); set(POSE.rightHip, 0.57, 0.62);
  set(POSE.leftKnee, 0.43, 0.82); set(POSE.rightKnee, 0.57, 0.82);
  set(POSE.leftAnkle, 0.43, 0.98); set(POSE.rightAnkle, 0.57, 0.98);
  return base.map(([x, y], i) => ({ x, y, z: 0, visibility: 0.95, ...(over[i] ?? {}) }));
}

export function makeFrame(t: number, over: Partial<Record<number, Partial<Landmark>>> = {},
  extra: Partial<FrameSample> = {}): FrameSample {
  return { t, pose: makePose(over), faceValid: true, ...extra };
}

/** Throw trajectory: setup (wrist still) -> takeback (wrist to face) -> release (fast) -> follow. */
export function throwFrames(n = 40, fps = 12): FrameSample[] {
  const frames: FrameSample[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / fps;
    const u = i / (n - 1);
    let wx: number, wy: number, ex: number, ey: number;
    if (u < 0.35) { wx = 0.60; wy = 0.28; ex = 0.66; ey = 0.42; }
    else if (u < 0.55) { const a = (u - 0.35) / 0.2; wx = 0.60 - 0.07 * a; wy = 0.28 - 0.04 * a; ex = 0.66; ey = 0.42; }
    else if (u < 0.7) { const a = (u - 0.55) / 0.15; wx = 0.53 + 0.10 * a; wy = 0.24 - 0.06 * a; ex = 0.66 - 0.02 * a; ey = 0.42 - 0.08 * a; }
    else { const a = (u - 0.7) / 0.3; wx = 0.63 - 0.03 * a; wy = 0.18 + 0.10 * a; ex = 0.64; ey = 0.34 + 0.04 * a; }
    frames.push(makeFrame(t, {
      [POSE.rightWrist]: { x: wx, y: wy },
      [POSE.rightElbow]: { x: ex, y: ey },
    }, {
      eyes: {
        left: { x: 0.47, y: 0.16 }, right: { x: 0.53, y: 0.16 },
        distancePx: 60, source: 'face',
      },
    }));
  }
  return frames;
}
