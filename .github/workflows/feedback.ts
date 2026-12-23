import type { EyeTiltResult } from './eyeTilt';
import type { CameraAngle, Metric } from './types';

export interface Feedback { good: string[]; improve: string[]; highlightIds: string[] }

const get = (ms: Metric[], id: string) => ms.find((m) => m.id === id)?.value ?? null;

/** Concise competitive-player 2-tier feedback rules. */
export function buildFeedback(
  angle: CameraAngle, metrics: Metric[], eye: EyeTiltResult | null,
): Feedback {
  const good: string[] = [], improve: string[] = [], highlightIds: string[] = [];
  const headSway = get(metrics, 'head-sway-x') ?? get(metrics, 'head-sway');
  if (headSway != null) {
    if (headSway <= 12) good.push('頭の位置が安定しています。目線の固定ができています。');
    else { improve.push('頭のブレが大きめです。構えからリリースまで視線の一点を固定する意識を持ちましょう。'); highlightIds.push('head-sway-x'); }
  }
  if (angle === 'front' && eye) {
    if (eye.rangeDeg != null && eye.rangeDeg <= 3) good.push(`両目の傾きの変化は${eye.rangeDeg.toFixed(1)}°以内で、首の軸が保てています。`);
    else if (eye.rangeDeg != null) improve.push(`両目の傾きが${eye.rangeDeg.toFixed(1)}°変化しています。テイクバックで首をかしげないよう、顎の位置を固定しましょう。`);
  }
  const shoulder = get(metrics, 'shoulder-tilt-release');
  if (shoulder != null && Math.abs(shoulder) <= 6) good.push('リリース時の肩ラインが水平に近く、力みが少ない形です。');
  else if (shoulder != null) { improve.push('リリースで利き肩が上がっています。肩を落としたまま腕だけを振るドリルが有効です。'); highlightIds.push('shoulder-tilt-release'); }
  const elbowSway = get(metrics, 'elbow-height-sway');
  if (elbowSway != null) {
    if (elbowSway <= 15) good.push('肘の高さが安定し、再現性の高い軌道です。');
    else { improve.push('肘の上下動が大きめです。肘を支点として固定し、前腕だけで引いて出す意識を持ちましょう。'); highlightIds.push('elbow-height-sway'); }
  }
  const plane = get(metrics, 'plane-wrist');
  if (plane != null && plane > 60) { improve.push('投球プレーンの横ブレが大きめです。肘が外に逃げていないか背面から確認しましょう。'); highlightIds.push('plane-wrist'); }
  if (!good.length) good.push('4局面の検出ができています。手動調整で局面を合わせて数値を詰めましょう。');
  if (!improve.length) improve.push('大きな崩れは見られません。同じ構えを繰り返す再現性の確認に進みましょう。');
  return { good: good.slice(0, 3), improve: improve.slice(0, 2), highlightIds };
}
