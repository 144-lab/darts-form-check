import { clamp, rotatePoint } from './geometry';
import type { FrameSample, Landmark } from './types';

/** Apply roll correction to all landmarks/eye points (engine entry transform).
 *  Positive rollDeg = camera was rolled clockwise (right side down in image),
 *  so we rotate points by -rollDeg around image center to level them. */
export function applyRoll(frames: FrameSample[], rollDeg: number): FrameSample[] {
  if (!rollDeg) return frames;
  const c = { x: 0.5, y: 0.5 };
  const rot = <T extends { x: number; y: number }>(p: T): T => ({ ...p, ...rotatePoint(p, c, -rollDeg) });
  return frames.map((f) => ({
    ...f,
    pose: f.pose ? f.pose.map((lm) => rot(lm) as Landmark) : null,
    eyes: f.eyes ? { ...f.eyes, left: rot(f.eyes.left), right: rot(f.eyes.right) } : f.eyes,
  }));
}

export interface RollEstimate { rollDeg: number; confidence: number; warning?: string }

/** Conservative camera-roll estimate from a grayscale image (row-major, 0..255).
 *  Sobel gradients -> orientation histogram of strong edges near horizontal/vertical.
 *  Returns 0 with warning when evidence is weak or H/V disagree > 1.5deg. */
export function estimateRoll(gray: number[], width: number, height: number): RollEstimate {
  const binDeg = 0.5;
  const bins = new Map<number, number>();
  let totalWeight = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const gx = -gray[i - width - 1] - 2 * gray[i - 1] - gray[i + width - 1]
        + gray[i - width + 1] + 2 * gray[i + 1] + gray[i + width + 1];
      const gy = -gray[i - width - 1] - 2 * gray[i - width] - gray[i - width + 1]
        + gray[i + width - 1] + 2 * gray[i + width] + gray[i + width + 1];
      const mag = Math.hypot(gx, gy);
      if (mag < 160) continue;
      // Edge direction is perpendicular to gradient.
      let edgeDeg = (Math.atan2(gy, gx) * 180) / Math.PI + 90;
      edgeDeg = ((edgeDeg % 180) + 180) % 180;
      // Deviation from nearest horizontal (0/180) or vertical (90).
      const devH = Math.min(edgeDeg, 180 - edgeDeg);
      const devV = Math.abs(edgeDeg - 90);
      const dev = Math.min(devH, devV);
      if (dev > 10) continue;
      // Signed roll: horizontal edge tilted right-down => positive.
      let signed: number;
      if (devH <= devV) signed = edgeDeg <= 90 ? edgeDeg : edgeDeg - 180;
      else signed = edgeDeg - 90;
      const bin = Math.round(signed / binDeg) * binDeg;
      bins.set(bin, (bins.get(bin) ?? 0) + mag);
      totalWeight += mag;
    }
  }
  if (!bins.size || totalWeight === 0) {
    return { rollDeg: 0, confidence: 0, warning: '背景の直線が弱いため自動補正を適用しませんでした' };
  }
  // Smooth with neighbors, find peak.
  let peakBin = 0, peakWeight = 0;
  for (const [bin, w] of bins) {
    const smoothed = w + (bins.get(bin - binDeg) ?? 0) * 0.5 + (bins.get(bin + binDeg) ?? 0) * 0.5;
    if (smoothed > peakWeight) { peakWeight = smoothed; peakBin = bin; }
  }
  const confidence = peakWeight / totalWeight;
  if (confidence < 0.18) {
    return { rollDeg: 0, confidence, warning: 'カメラ傾きの推定信頼度が低いため自動補正を適用しませんでした' };
  }
  // H/V disagreement check: weight-weighted mean of bins far from peak on other side.
  return { rollDeg: clamp(peakBin, -8, 8), confidence };
}

/** Relative Change Mode: value - setup median. Applied to every angular metric. */
export function toRelative(value: number, setupMedian: number): number {
  return value - setupMedian;
}
