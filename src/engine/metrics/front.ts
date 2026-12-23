import { idx, nearestFrame, rangeOf, series, shoulderTilt } from './common';
import { POSE, type FrameSample, type Handedness, type Metric, type PhaseTimes } from '../types';

export function frontMetrics(
  frames: FrameSample[], phases: PhaseTimes, handedness: Handedness, refLen: number,
): Metric[] {
  const i = idx(handedness);
  const pct = (v: number) => (refLen > 0 ? (v / refLen) * 100 : null);
  const noseX = series(frames, (p) => p[POSE.nose].x);
  const noseY = series(frames, (p) => p[POSE.nose].y);
  const wristX = series(frames, (p) => p[i.wrist].x);
  const elbowX = series(frames, (p) => p[i.elbow].x);
  const setup = nearestFrame(frames, phases.setup)?.pose;
  const release = nearestFrame(frames, phases.release)?.pose;
  const follow = nearestFrame(frames, phases.follow)?.pose;
  return [
    { id: 'head-sway-x', label: '頭の左右ブレ', value: pct(rangeOf(noseX)), unit: '%基準長' },
    { id: 'head-sway-y', label: '頭の上下ブレ', value: pct(rangeOf(noseY)), unit: '%基準長' },
    { id: 'wrist-lateral', label: '利き手首の横ブレ', value: pct(rangeOf(wristX)), unit: '%基準長' },
    { id: 'elbow-lateral', label: '肘の横ブレ', value: pct(rangeOf(elbowX)), unit: '%基準長' },
    { id: 'shoulder-tilt-setup', label: '肩ラインの傾き（構え）', value: setup ? shoulderTilt(setup) : null, unit: '°' },
    { id: 'shoulder-tilt-release', label: '肩ラインの傾き（リリース）', value: release ? shoulderTilt(release) : null, unit: '°' },
    {
      id: 'follow-direction', label: 'フォロースルーの抜け方向（横ずれ）',
      value: release && follow ? pct(follow[i.wrist].x - release[i.wrist].x) : null, unit: '%基準長',
    },
    {
      id: 'face-turn', label: '顔向き変化（鼻の偏り）', estimate: true,
      value: pct(rangeOf(series(frames, (p) =>
        p[POSE.nose].x - (p[POSE.leftShoulder].x + p[POSE.rightShoulder].x) / 2))),
      unit: '%基準長',
    },
  ];
}
