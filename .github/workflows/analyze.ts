import { applyRoll, toRelative } from './cameraRoll';
import { analyzeEyeTilt, type EyeTiltResult } from './eyeTilt';
import { buildFeedback, type Feedback } from './feedback';
import { median } from './geometry';
import { backMetrics } from './metrics/back';
import { frontMetrics } from './metrics/front';
import { sideMetrics } from './metrics/side';
import { medianReference, type Reference } from './normalize';
import { detectPhases } from './phases';
import type { AnalyzeOptions, FrameSample, Metric, PhaseTimes } from './types';

export interface AnalysisResult {
  phases: PhaseTimes;
  reference: Reference | null;
  eyeTilt: EyeTiltResult | null;
  metrics: Metric[];
  feedback: Feedback;
  frames: FrameSample[]; // roll-corrected, for overlay drawing
  warnings: string[];
}

const ANGULAR_IDS = /tilt|lean|angle|forearm|elbow$/;

export function analyze(rawFrames: FrameSample[], opts: AnalyzeOptions): AnalysisResult {
  const frames = applyRoll(rawFrames, opts.rollDeg);
  const phases = opts.phases ?? detectPhases(frames, opts.handedness, opts.angle);
  const reference = medianReference(frames);
  const refLen = reference?.length ?? 0;
  const eyeTilt = opts.angle === 'front'
    ? analyzeEyeTilt(frames, phases, opts.handedness) : null;
  let metrics = opts.angle === 'front'
    ? frontMetrics(frames, phases, opts.handedness, refLen)
    : opts.angle === 'side'
      ? sideMetrics(frames, phases, opts.handedness, refLen)
      : backMetrics(frames, phases, opts.handedness, refLen);

  if (opts.displayMode === 'relative') {
    // Setup-median baseline per angular metric family: use setup value when present,
    // otherwise subtract setup-phase eye/shoulder baseline approximation via metric itself.
    const setupBaseline = new Map<string, number>();
    for (const m of metrics) {
      if (m.id.endsWith('-setup') && m.value != null) {
        setupBaseline.set(m.id.replace(/-setup$/, ''), m.value);
      }
    }
    metrics = metrics.map((m) => {
      if (m.value == null || m.unit !== '°') return m;
      const baseKey = m.id.replace(/-(setup|release|takeback|follow)$/, '');
      const base = setupBaseline.get(baseKey);
      if (base == null || !ANGULAR_IDS.test(m.id)) return m;
      return { ...m, value: toRelative(m.value, base), note: '構え時0°基準' };
    });
    if (eyeTilt && eyeTilt.phaseValues.setup != null) {
      const base = eyeTilt.phaseValues.setup;
      for (const k of Object.keys(eyeTilt.phaseValues) as (keyof typeof eyeTilt.phaseValues)[]) {
        const v = eyeTilt.phaseValues[k];
        if (v != null) eyeTilt.phaseValues[k] = toRelative(v, base);
      }
      eyeTilt.points = eyeTilt.points.map((p) => ({
        ...p, tiltDeg: p.tiltDeg == null ? null : toRelative(p.tiltDeg, base),
      }));
    }
  }

  const warnings: string[] = [];
  if (phases.confidence < 0.55) warnings.push('局面検出の確信度が低めです。「合わせ直す」で局面時刻を確認してください。');
  if (frames.some((f) => f.personSwitch)) warnings.push('人物が切り替わった可能性のあるフレームがあります。ROIを狭めるか区間を調整してください。');
  if (eyeTilt?.estimate && opts.angle === 'front') warnings.push('両目の傾きはPoseによる目安値です（顔が小さい、またはFace検出不足）。');
  if (opts.angle === 'front') warnings.push('横や背面からも撮影すると、肘の上下軌道や投球ラインをより詳しく確認できます。');
  void median;
  return {
    phases, reference, eyeTilt, metrics,
    feedback: buildFeedback(opts.angle, metrics, eyeTilt),
    frames, warnings,
  };
}
