import { dist, median } from './geometry';
import { POSE, type CameraAngle, type FrameSample } from './types';

export interface AngleFeatures {
  shoulderTorsoRatio: number; // shoulder width / torso length
  hipShoulderRatio: number;
  faceRate: number; // fraction frames face valid
  noseOffset: number; // nose x offset from shoulder mid, / shoulder width
  earVisibilityDiff: number;
  shoulderOrder: number; // leftShoulder.x - rightShoulder.x sign/magnitude normalized
}
export interface AngleResult { angle: CameraAngle; confidence: number; features: AngleFeatures }

export function extractFeatures(frames: FrameSample[]): AngleFeatures {
  const valid = frames.filter((f) => f.pose && !f.excluded);
  const ratios: number[] = [], hipRatios: number[] = [], noseOffs: number[] = [], earDiffs: number[] = [], orders: number[] = [];
  for (const f of valid) {
    const p = f.pose!;
    const sw = dist(p[POSE.leftShoulder], p[POSE.rightShoulder]);
    const torso = dist(
      { x: (p[POSE.leftShoulder].x + p[POSE.rightShoulder].x) / 2, y: (p[POSE.leftShoulder].y + p[POSE.rightShoulder].y) / 2 },
      { x: (p[POSE.leftHip].x + p[POSE.rightHip].x) / 2, y: (p[POSE.leftHip].y + p[POSE.rightHip].y) / 2 });
    if (torso > 0.01) ratios.push(sw / torso);
    if (sw > 0.01) {
      hipRatios.push(dist(p[POSE.leftHip], p[POSE.rightHip]) / sw);
      const midX = (p[POSE.leftShoulder].x + p[POSE.rightShoulder].x) / 2;
      noseOffs.push((p[POSE.nose].x - midX) / sw);
      orders.push((p[POSE.leftShoulder].x - p[POSE.rightShoulder].x) / sw);
    }
    earDiffs.push(Math.abs((p[POSE.leftEar].visibility ?? 0) - (p[POSE.rightEar].visibility ?? 0)));
  }
  return {
    shoulderTorsoRatio: median(ratios) || 0,
    hipShoulderRatio: median(hipRatios) || 0,
    faceRate: frames.length ? frames.filter((f) => f.faceValid).length / frames.length : 0,
    noseOffset: median(noseOffs) || 0,
    earVisibilityDiff: median(earDiffs) || 0,
    shoulderOrder: median(orders) || 0,
  };
}

/** 3-angle detection from setup-segment median features.
 *  Front: wide shoulders + face visible. Back: wide shoulders, no face.
 *  Side: narrow shoulders (ratio < ~0.5). 0.5-0.7 band = low confidence. */
export function detectAngle(frames: FrameSample[]): AngleResult {
  const f = extractFeatures(frames);
  const wide = f.shoulderTorsoRatio;
  let angle: CameraAngle;
  let confidence: number;
  if (wide < 0.42) {
    angle = 'side';
    confidence = 0.65 + Math.min(0.3, (0.42 - wide) * 1.2) + (f.earVisibilityDiff > 0.3 ? 0.05 : 0);
  } else if (wide > 0.68) {
    angle = f.faceRate > 0.25 ? 'front' : 'back';
    confidence = 0.65 + Math.min(0.25, (wide - 0.68) * 0.8) + (f.faceRate > 0.6 || f.faceRate < 0.05 ? 0.1 : 0);
  } else {
    // Boundary band 0.45..0.75 (angled stance): lean by face + width, low confidence.
    angle = wide < 0.55 ? 'side' : f.faceRate > 0.25 ? 'front' : 'back';
    confidence = 0.4 + Math.abs(wide - 0.55) * 0.8;
  }
  return { angle, confidence: Math.min(0.98, confidence), features: f };
}
