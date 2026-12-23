import { idx, nearestFrame, rangeOf, series, shoulderTilt, torsoLean } from './common';
import { POSE, type FrameSample, type Handedness, type Metric, type PhaseTimes } from '../types';

export function backMetrics(
  frames: FrameSample[], phases: PhaseTimes, handedness: Handedness, refLen: number,
): Metric[] {
  const i = idx(handedness);
  const pct = (v: number) => (refLen > 0 ? (v / refLen) * 100 : null);
  const setup = nearestFrame(frames, phases.setup)?.pose;
  const release = nearestFrame(frames, phases.release)?.pose;
  return [
    { id: 'plane-wrist', label: '投球プレーン横ブレ（手首）', value: pct(rangeOf(series(frames, (p) => p[i.wrist].x))), unit: '%基準長' },
    { id: 'plane-elbow', label: '投球プレーン横ブレ（肘）', value: pct(rangeOf(series(frames, (p) => p[i.elbow].x))), unit: '%基準長' },
    { id: 'head-sway-x', label: '頭の左右ブレ', value: pct(rangeOf(series(frames, (p) => p[POSE.nose].x))), unit: '%基準長' },
    { id: 'shoulder-tilt-setup', label: '肩ラインの傾き（構え）', value: setup ? shoulderTilt(setup) : null, unit: '°' },
    { id: 'shoulder-tilt-release', label: '肩ラインの傾き（リリース）', value: release ? shoulderTilt(release) : null, unit: '°' },
    { id: 'torso-sway', label: '体幹の左右軸ブレ', value: pct(rangeOf(series(frames, (p) =>
      (p[POSE.leftShoulder].x + p[POSE.rightShoulder].x) / 2))), unit: '%基準長' },
    { id: 'torso-lean', label: '体幹の傾き（リリース）', value: release ? torsoLean(release) : null, unit: '°' },
    { id: 'hip-sway', label: '骨盤の横ブレ', estimate: true, value: pct(rangeOf(series(frames, (p) =>
      (p[POSE.leftHip].x + p[POSE.rightHip].x) / 2))), unit: '%基準長' },
  ];
}
