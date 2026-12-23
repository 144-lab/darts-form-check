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

/** Release-first bidirectional search: find the single most prominent
 *  release (extension/acceleration peak), then search backward for
 *  takeback/setup and forward for follow-through. Prevents setup
 *  micro-motion (or follow pose) being labelled as the whole throw. */
export function detectPhases(
  frames: FrameSample[], handedness: Handedness, angle: CameraAngle,
): PhaseTimes {
  const sig = signals(frames, handedness);
  const t0 = frames[0]?.t ?? 0, t1 = frames[frames.length - 1]?.t ?? t0;
  if (sig.length < 8) {
    return { setup: t0, takeback: t0 + (t1 - t0) / 3, release: t0 + (2 * (t1 - t0)) / 3, follow: t1, confidence: 0.2 };
  }
  const rawScore = sig.map((s) => angle === 'side' ? s.wristSpeed : s.depthScore);
  // Smooth score (3-pt mean) so a one-frame jitter cannot become release.
  const score = rawScore.map((v, i) => {
    const a = rawScore[Math.max(0, i - 1)], c = rawScore[Math.min(rawScore.length - 1, i + 1)];
    return (a + v + c) / 3;
  });
  const segs = raisedSegments(sig).filter((s) => sig[s.b].t - sig[s.a].t >= 0.3);
  const seg = segs.length ? segs.reduce((m, s) => (s.score > m.score ? s : m)) : null;
  // Release candidates: raised frames; require elbow/forearm excursion in
  // a +-0.6s window (real throw) so raised setup micro-motion loses.
  let releaseIdx = -1, bestRel = -Infinity;
  for (let i = 0; i < sig.length; i++) {
    if (!sig[i].raised) continue;
    // Not the first raised frame after hands-down prep (position jump).
    const prevRaised = sig.slice(Math.max(0, i - 3), i).some((s) => s.raised && sig[i].t - s.t <= 0.3);
    if (!prevRaised) continue;
    const win = sig.filter((s) => Math.abs(s.t - sig[i].t) <= 0.6);
    const elbowRange = Math.max(...win.map((s) => s.elbowAngle)) - Math.min(...win.map((s) => s.elbowAngle));
    const foreRange = Math.max(...win.map((s) => s.forearmRatio)) - Math.min(...win.map((s) => s.forearmRatio));
    const gate = Math.min(1, elbowRange / 30 + foreRange / 0.3);
    const inSeg = !seg || (i >= seg.a && i <= seg.b) ? 1 : 0.4;
    const v = score[i] * (0.1 + 0.9 * gate) * inSeg;
    if (v > bestRel) { bestRel = v; releaseIdx = i; }
  }
  if (releaseIdx < 0) releaseIdx = score.indexOf(Math.max(...score));
  const peakSpeed = score[releaseIdx];
  const lo = seg ? Math.min(seg.a, releaseIdx) : 0;

  // Backward: takeback = most drawn-in extremum 0.08-1.2s before release
  // (min elbow angle + forearm ratio + wrist-face distance).
  let takebackIdx = releaseIdx, best = Infinity;
  for (let i = 0; i < releaseIdx; i++) {
    const dt = sig[releaseIdx].t - sig[i].t;
    if (dt < 0.08 || dt > 1.2) continue;
    const v = sig[i].elbowAngle + sig[i].forearmRatio * 60 + sig[i].wristFaceDist * 20;
    if (v < best) { best = v; takebackIdx = i; }
  }
  if (takebackIdx === releaseIdx) takebackIdx = Math.max(0, releaseIdx - 1);

  // Backward further: setup = last stable raised frame >=0.12s before
  // takeback (search up to 2.5s), else earliest raised before takeback.
  let setupIdx = Math.max(0, takebackIdx - 1);
  for (let i = takebackIdx - 1; i >= 0; i--) {
    const dt = sig[takebackIdx].t - sig[i].t;
    if (dt > 2.5) break;
    if (!sig[i].raised) continue;
    setupIdx = i;
    if (dt >= 0.12 && sig[i].raised && sig[i].wristSpeed <= Math.max(0.6, peakSpeed * 0.2)) break;
  }
  if (setupIdx >= takebackIdx) setupIdx = Math.max(0, takebackIdx - 1);

  // Forward: follow = extension completes: max elbow+forearm-z 0.15-1.5s
  // after release, preferring where speed has decayed.
  let followIdx = Math.min(sig.length - 1, releaseIdx + 1), bestFol = -Infinity;
  for (let i = releaseIdx + 1; i < sig.length; i++) {
    const dt = sig[i].t - sig[releaseIdx].t;
    if (dt > 1.5) break;
    if (dt < 0.15) continue;
    const ext = sig[i].elbowAngle / 180 + sig[i].forearmRatio - sig[i].wristZ;
    const decay = 1 - Math.min(1, score[i] / Math.max(0.01, peakSpeed));
    const v = ext + decay * 0.5;
    if (v > bestFol) { bestFol = v; followIdx = i; }
  }

  let confidence = 0.85;
  if (!seg) confidence -= 0.35;
  if (peakSpeed < 1.2) confidence -= 0.3;
  if (sig[followIdx].t - sig[setupIdx].t < 0.5) confidence -= 0.25;
  const elbowSpan = Math.max(...sig.map((s) => s.elbowAngle)) - Math.min(...sig.map((s) => s.elbowAngle));
  if (angle !== 'side' && elbowSpan < 18) confidence -= 0.3;
  void lo;
  return {
    setup: sig[setupIdx].t, takeback: sig[takebackIdx].t,
    release: sig[releaseIdx].t, follow: sig[followIdx].t,
    confidence: Math.max(0.1, Math.min(0.95, confidence)),
  };
}
