import { dist, midpoint } from './geometry';
import { POSE, type Landmark } from './types';

export type ReferenceKind = 'height' | 'torso' | 'shoulderWidth' | 'faceWidth';
export interface Reference { kind: ReferenceKind; length: number; label: string }

const vis = (lm: Landmark[] | null, i: number) => !!lm && (lm[i]?.visibility ?? 1) >= 0.5;

/** Normalization fallback: height -> torso -> shoulder width -> face width. */
export function referenceLength(pose: Landmark[] | null): Reference | null {
  if (!pose) return null;
  const shoulderMid = midpoint(pose[POSE.leftShoulder], pose[POSE.rightShoulder]);
  const hipMid = midpoint(pose[POSE.leftHip], pose[POSE.rightHip]);
  if (vis(pose, POSE.leftAnkle) && vis(pose, POSE.rightAnkle) && vis(pose, POSE.nose)) {
    const ankleMid = midpoint(pose[POSE.leftAnkle], pose[POSE.rightAnkle]);
    const len = dist(pose[POSE.nose], ankleMid);
    if (len > 0.05) return { kind: 'height', length: len, label: '身長（頭〜足首）' };
  }
  if (vis(pose, POSE.leftHip) && vis(pose, POSE.rightHip)) {
    const len = dist(shoulderMid, hipMid);
    if (len > 0.05) return { kind: 'torso', length: len, label: '体幹長（肩〜腰）' };
  }
  const sw = dist(pose[POSE.leftShoulder], pose[POSE.rightShoulder]);
  if (sw > 0.02) return { kind: 'shoulderWidth', length: sw, label: '肩幅' };
  const fw = dist(pose[POSE.leftEar], pose[POSE.rightEar]);
  if (fw > 0.005) return { kind: 'faceWidth', length: fw, label: '顔幅' };
  return null;
}

/** Median reference over frames (stable denominator). */
export function medianReference(frames: { pose: Landmark[] | null }[]): Reference | null {
  const refs = frames.map((f) => referenceLength(f.pose)).filter(Boolean) as Reference[];
  if (!refs.length) return null;
  // Prefer the most common kind, median length within it.
  const counts = new Map<ReferenceKind, Reference[]>();
  for (const r of refs) counts.set(r.kind, [...(counts.get(r.kind) ?? []), r]);
  const best = [...counts.values()].sort((a, b) => b.length - a.length)[0];
  const lens = best.map((r) => r.length).sort((a, b) => a - b);
  return { ...best[0], length: lens[Math.floor(lens.length / 2)] };
}
