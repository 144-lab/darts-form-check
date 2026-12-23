import { dist, jointAngleDeg } from './geometry';
import { POSE, type CameraAngle, type FrameSample, type Handedness, type PhaseTimes } from './types';

interface Sig { t: number; wristY: number; wristSpeed: number; elbowAngle: number; wristFaceDist: number }

function signals(frames: FrameSample[], handedness: Handedness): Sig[] {
  const wIdx = handedness === 'right' ? POSE.rightWrist : POSE.leftWrist;
  const eIdx = handedness === 'right' ? POSE.rightElbow : POSE.leftElbow;
  const sIdx = handedness === 'right' ? POSE.rightShoulder : POSE.leftShoulder;
  const out: Sig[] = [];
  let prev: { t: number; x: number; y: number } | null = null;
  for (const f of frames) {
    if (!f.pose || f.excluded) continue;
    const w = f.pose[wIdx];
    const speed = prev && f.t > prev.t ? Math.hypot(w.x - prev.x, w.y - prev.y) / (f.t - prev.t) : 0;
    out.push({
      t: f.t, wristY: w.y, wristSpeed: speed,
      elbowAngle: jointAngleDeg(f.pose[sIdx], f.pose[eIdx], w),
      wristFaceDist: dist(w, f.pose[POSE.nose]),
    });
    prev = { t: f.t, x: w.x, y: w.y };
  }
  return out;
}

/** Strict sequential 4-phase detection: Setup -> Takeback -> Release -> Follow. */
export function detectPhases(
  frames: FrameSample[], handedness: Handedness, angle: CameraAngle,
): PhaseTimes {
  const sig = signals(frames, handedness);
  if (sig.length < 4) {
    const t0 = frames[0]?.t ?? 0, t1 = frames[frames.length - 1]?.t ?? t0;
    return { setup: t0, takeback: t0 + (t1 - t0) / 3, release: t0 + (2 * (t1 - t0)) / 3, follow: t1, confidence: 0.2 };
  }
  // Setup: last stable (low wrist speed) frame in first 60% before main motion.
  const maxSpeed = Math.max(...sig.map((s) => s.wristSpeed));
  const motionStart = sig.findIndex((s) => s.wristSpeed > Math.max(0.25, maxSpeed * 0.35));
  let setupIdx = 0;
  const searchEnd = motionStart > 0 ? motionStart : Math.floor(sig.length * 0.4);
  for (let i = 0; i < Math.max(1, searchEnd); i++) {
    if (sig[i].wristSpeed <= Math.max(0.12, maxSpeed * 0.15)) setupIdx = i;
  }
  // Release candidate region: after setup, wrist speed peak in latter part.
  let releaseIdx = setupIdx + 1;
  for (let i = setupIdx + 1; i < sig.length; i++) {
    if (sig[i].wristSpeed >= sig[releaseIdx].wristSpeed) releaseIdx = i;
  }
  // Takeback: between setup and release. Side: min elbow angle; front/back:
  // wrist closest to face / turning point of wristY.
  let takebackIdx = setupIdx;
  for (let i = setupIdx; i <= releaseIdx; i++) {
    if (angle === 'side') {
      if (sig[i].elbowAngle <= sig[takebackIdx].elbowAngle) takebackIdx = i;
    } else if (sig[i].wristFaceDist <= sig[takebackIdx].wristFaceDist) {
      takebackIdx = i;
    }
  }
  if (takebackIdx <= setupIdx) takebackIdx = Math.min(releaseIdx, setupIdx + 1);
  // Follow: after release, elbow extension peak then speed decay.
  let followIdx = sig.length - 1;
  let bestElbow = -1;
  for (let i = releaseIdx; i < sig.length; i++) {
    if (sig[i].elbowAngle > bestElbow) { bestElbow = sig[i].elbowAngle; followIdx = i; }
  }
  // Confidence heuristics.
  let confidence = 0.85;
  if (maxSpeed < 0.3) confidence -= 0.35;
  if (releaseIdx <= takebackIdx) confidence -= 0.3;
  if (sig.length < 15) confidence -= 0.15;
  return {
    setup: sig[setupIdx].t, takeback: sig[takebackIdx].t,
    release: sig[releaseIdx].t, follow: sig[followIdx].t,
    confidence: Math.max(0.1, Math.min(0.95, confidence)),
  };
}
