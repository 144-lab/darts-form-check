import { dist, jointAngleDeg } from './geometry';
import { POSE, type CameraAngle, type FrameSample, type Handedness, type PhaseTimes } from './types';

interface Sig {
  t: number; wristY: number; wristSpeed: number; elbowAngle: number;
  wristFaceDist: number; raised: boolean; torso: number;
  wristZ: number; forearmRatio: number; extension: number; depthScore: number;
}

function signals(frames: FrameSample[], handedness: Handedness): Sig[] {
  const wIdx = handedness === 'right' ? POSE.rightWrist : POSE.leftWrist;
  const eIdx = handedness === 'right' ? POSE.rightElbow : POSE.leftElbow;
  const sIdx = handedness === 'right' ? POSE.rightShoulder : POSE.leftShoulder;
  const hIdx = handedness === 'right' ? POSE.rightHip : POSE.leftHip;
  const raw: { t: number; x: number; y: number }[] = [];
  const base: Omit<Sig, 'wristSpeed'|'extension'|'depthScore'>[] = [];
  for (const f of frames) {
    if (!f.pose || f.excluded) continue;
    const w = f.pose[wIdx], s = f.pose[sIdx], h = f.pose[hIdx];
    // Torso length normalizes speeds/distances across letterboxed or
    // differently-scaled videos (raw normalized coords compress motion).
    const torso = Math.max(0.03, Math.hypot(s.x - h.x, s.y - h.y));
    raw.push({ t: f.t, x: w.x, y: w.y });
    const e = f.pose[eIdx];
    const upper = Math.max(0.01, Math.hypot(e.x - s.x, e.y - s.y));
    const fore = Math.hypot(w.x - e.x, w.y - e.y);
    base.push({
      t: f.t, wristY: w.y, torso,
      wristZ: w.z ?? 0, forearmRatio: fore / upper,
      elbowAngle: jointAngleDeg(s, f.pose[eIdx], w),
      wristFaceDist: dist(w, f.pose[POSE.nose]) / torso,
      // Throwing wrist up around shoulder/face height. Preparation
      // (both hands low holding darts) fails this gate.
      raised: w.y <= s.y + 0.35 * torso,
    });
  }
  // 3-point median smoothing kills single-frame landmark jitter spikes
  // that otherwise look like a release during preparation.
  const sm = raw.map((p, i) => {
    const a = raw[Math.max(0, i - 1)], b = p, c = raw[Math.min(raw.length - 1, i + 1)];
    const med = (u: number, v: number, w: number) => [u, v, w].sort((m, n) => m - n)[1];
    return { t: p.t, x: med(a.x, b.x, c.x), y: med(a.y, b.y, c.y) };
  });
  // Speed over a ±2-frame window: a single-frame step (arm entering the
  // raised gate, landmark jump) must not outscore the real release.
  return base.map((s, i) => {
    const a = sm[Math.max(0, i - 2)], b = sm[Math.min(sm.length - 1, i + 2)];
    const speed = b.t > a.t
      ? Math.hypot(b.x - a.x, b.y - a.y) / (b.t - a.t) / s.torso
      : 0;
    const pa = base[Math.max(0, i - 2)], pb = base[Math.min(base.length - 1, i + 2)];
    const dt = Math.max(0.01, pb.t - pa.t);
    // Front view: throw is mostly depth. Elbow extension rate, forearm
    // apparent-length growth and wrist z moving toward camera (z drops)
    // reveal release even when 2D wrist travel is tiny.
    const extension = Math.max(0, (pb.elbowAngle - pa.elbowAngle) / dt) / 180
      + Math.max(0, (pb.forearmRatio - pa.forearmRatio) / dt)
      + Math.max(0, (pa.wristZ - pb.wristZ) / dt);
    return { ...s, wristSpeed: speed, extension, depthScore: speed + extension * 1.5 };
  });
}

/** Raised-arm segments (gaps <=0.3s bridged), scored by motion amount. */
function raisedSegments(sig: Sig[]): { a: number; b: number; score: number }[] {
  const segs: { a: number; b: number; score: number }[] = [];
  let a = -1, lastRaised = -1;
  const flush = () => {
    if (a < 0) return;
    const slice = sig.slice(a, lastRaised + 1);
    const travel = slice.reduce((sum, s) => sum + s.depthScore, 0);
    const peak = Math.max(...slice.map((s) => s.depthScore));
    const elbowRange = Math.max(...slice.map((s) => s.elbowAngle)) - Math.min(...slice.map((s) => s.elbowAngle));
    const foreRange = Math.max(...slice.map((s) => s.forearmRatio)) - Math.min(...slice.map((s) => s.forearmRatio));
    // Setup micro-motion: tiny elbow/forearm change -> heavily penalized.
    const motionGate = Math.min(1, elbowRange / 35 + foreRange / 0.35);
    segs.push({ a, b: lastRaised, score: (peak + travel * 0.05) * (0.15 + 0.85 * motionGate) });
    a = -1;
  };
  sig.forEach((s, i) => {
    if (s.raised) { if (a < 0) a = i; lastRaised = i; }
    else if (a >= 0 && s.t - sig[lastRaised].t > 0.3) flush();
  });
  flush();
  return segs;
}

/** Strict sequential 4-phase detection: Setup -> Takeback -> Release -> Follow. */
export function detectPhases(
  frames: FrameSample[], handedness: Handedness, angle: CameraAngle,
): PhaseTimes {
  const sig = signals(frames, handedness);
  const t0 = frames[0]?.t ?? 0, t1 = frames[frames.length - 1]?.t ?? t0;
  if (sig.length < 8) {
    return { setup: t0, takeback: t0 + (t1 - t0) / 3, release: t0 + (2 * (t1 - t0)) / 3, follow: t1, confidence: 0.2 };
  }
  const segs = raisedSegments(sig).filter((s) => sig[s.b].t - sig[s.a].t >= 0.3);
  const seg = segs.length ? segs.reduce((m, s) => (s.score > m.score ? s : m)) : null;
  const lo = seg ? seg.a : 0;
  const hi = seg ? seg.b : sig.length - 1;

  // Release: wrist-speed peak inside the raised segment (not preparation).
  let releaseIdx = -1;
  for (let i = lo; i <= hi; i++) {
    if (seg && sig[i].t - sig[lo].t < 0.2 && sig[hi].t - sig[lo].t > 0.6) continue;
    const sc=(j:number)=>angle==='side'?sig[j].wristSpeed:sig[j].depthScore;
    if (releaseIdx < 0 || sc(i) >= sc(releaseIdx)) releaseIdx = i;
  }
  const peakSpeed = angle==='side'?sig[releaseIdx].wristSpeed:sig[releaseIdx].depthScore;

  // Takeback: 0.08–1.2s before release; side = min elbow angle,
  // front/back = wrist closest to face.
  let takebackIdx = releaseIdx;
  let best = Infinity;
  for (let i = lo; i < releaseIdx; i++) {
    const dt = sig[releaseIdx].t - sig[i].t;
    if (dt < 0.08 || dt > 1.2) continue;
    const v = angle === 'side' ? sig[i].elbowAngle : sig[i].elbowAngle + sig[i].forearmRatio * 60 + sig[i].wristFaceDist * 20;
    if (v < best) { best = v; takebackIdx = i; }
  }
  if (takebackIdx === releaseIdx) takebackIdx = Math.max(lo, releaseIdx - 1);

  // Setup: last stable raised frame at least 0.12s before takeback,
  // searching back up to 2s; else the segment start.
  let setupIdx = lo;
  for (let i = takebackIdx - 1; i >= lo; i--) {
    const dt = sig[takebackIdx].t - sig[i].t;
    if (dt > 2) break;
    if (dt >= 0.12 && sig[i].wristSpeed <= Math.max(0.6, peakSpeed * 0.2)) { setupIdx = i; break; }
    setupIdx = i;
  }
  if (setupIdx >= takebackIdx) setupIdx = Math.max(0, takebackIdx - 1);

  // Follow: elbow-extension peak 0.15–1.5s after release.
  let followIdx = Math.min(sig.length - 1, releaseIdx + 1);
  let bestElbow = -1;
  for (let i = releaseIdx + 1; i < sig.length; i++) {
    const dt = sig[i].t - sig[releaseIdx].t;
    if (dt > 1.5) break;
    const ext = sig[i].elbowAngle + sig[i].forearmRatio * 40 - sig[i].wristZ * 30;
    if (dt >= 0.15 && ext > bestElbow) { bestElbow = ext; followIdx = i; }
  }
  if (sig[followIdx].t - sig[releaseIdx].t < 0.15 && followIdx < sig.length - 1) {
    followIdx = Math.min(sig.length - 1, followIdx + 1);
  }

  let confidence = 0.85;
  if (!seg) confidence -= 0.35;
  if (peakSpeed < 1.2) confidence -= 0.3;
  if (sig[followIdx].t - sig[setupIdx].t < 0.5) confidence -= 0.25;
  const elbowSpan = Math.max(...sig.slice(lo, hi + 1).map((s) => s.elbowAngle)) - Math.min(...sig.slice(lo, hi + 1).map((s) => s.elbowAngle));
  if (angle !== 'side' && elbowSpan < 18) confidence -= 0.3;
  return {
    setup: sig[setupIdx].t, takeback: sig[takebackIdx].t,
    release: sig[releaseIdx].t, follow: sig[followIdx].t,
    confidence: Math.max(0.1, Math.min(0.95, confidence)),
  };
}
