import { elbowAngle, forearmAngle, idx, nearestFrame, rangeOf, series, torsoLean } from './common';
import { POSE, type FrameSample, type Handedness, type Metric, type PhaseTimes } from '../types';

export function sideMetrics(
  frames: FrameSample[], phases: PhaseTimes, handedness: Handedness, refLen: number,
): Metric[] {
  const i = idx(handedness);
  const pct = (v: number) => (refLen > 0 ? (v / refLen) * 100 : null);
  const setup = nearestFrame(frames, phases.setup)?.pose;
  const takeback = nearestFrame(frames, phases.takeback)?.pose;
  const release = nearestFrame(frames, phases.release)?.pose;
  const follow = nearestFrame(frames, phases.follow)?.pose;
  const tempo = phases.release > phases.takeback && phases.takeback > phases.setup
    ? (phases.takeback - phases.setup) / (phases.release - phases.takeback) : null;
  return [
    { id: 'elbow-height-sway', label: '肘の高さブレ', value: pct(rangeOf(series(frames, (p) => p[i.elbow].y))), unit: '%基準長' },
    { id: 'head-sway', label: '頭のブレ（上下）', value: pct(rangeOf(series(frames, (p) => p[POSE.nose].y))), unit: '%基準長' },
    { id: 'takeback-elbow', label: 'テイクバック最深点の肘角度', value: takeback ? elbowAngle(takeback, handedness) : null, unit: '°' },
    { id: 'release-elbow', label: 'リリース時の肘角度', value: release ? elbowAngle(release, handedness) : null, unit: '°' },
    { id: 'release-forearm', label: 'リリース時の前腕角度', value: release ? forearmAngle(release, handedness) : null, unit: '°' },
    { id: 'follow-elbow', label: 'フォロースルーの肘伸展角度', value: follow ? elbowAngle(follow, handedness) : null, unit: '°' },
    { id: 'torso-lean-setup', label: '体幹の前傾（構え）', value: setup ? torsoLean(setup) : null, unit: '°' },
    { id: 'torso-lean-release', label: '体幹の前傾（リリース）', value: release ? torsoLean(release) : null, unit: '°' },
    { id: 'tempo-ratio', label: '動作テンポ比率（引く:出す）', value: tempo, unit: '倍' },
  ];
}
