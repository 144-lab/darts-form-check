export interface Point { x: number; y: number }
export interface Landmark extends Point { z?: number; visibility?: number }
export type CameraAngle = 'front' | 'side' | 'back';
export type Handedness = 'right' | 'left';
export type VideoKind = 'normal' | 'dartslive';
export type DisplayMode = 'absolute' | 'relative';

/** MediaPipe Pose landmark indices used by the engine. */
export const POSE = {
  nose: 0, leftEye: 2, rightEye: 5, leftEar: 7, rightEar: 8,
  leftShoulder: 11, rightShoulder: 12, leftElbow: 13, rightElbow: 14,
  leftWrist: 15, rightWrist: 16, leftHip: 23, rightHip: 24,
  leftKnee: 25, rightKnee: 26, leftAnkle: 27, rightAnkle: 28,
} as const;

export interface EyePoints {
  /** Eye-corner midpoints (primary). Normalized video coordinates. */
  left: Point; right: Point;
  /** Inter-eye distance in inference-input pixels (for the 25px rule). */
  distancePx: number;
  source: 'face' | 'pose';
  /** Face centerline (glabella->chin fit) for occlusion-stable roll. */
  faceLine?: { top: Point; bottom: Point; rollDeg: number };
}

export interface FrameSample {
  /** Seconds from video start. */
  t: number;
  /** 33 pose landmarks in full-video normalized coordinates, or null if missing/blackout. */
  pose: Landmark[] | null;
  eyes?: EyePoints | null;
  faceValid?: boolean;
  /** True when the frame was excluded (blackout / walk-by). */
  excluded?: boolean;
  personSwitch?: boolean;
}

export interface PhaseTimes {
  setup: number; takeback: number; release: number; follow: number;
  confidence: number; // 0..1
}

export interface Metric {
  id: string; label: string; value: number | null; unit: string;
  estimate?: boolean; note?: string;
}

export interface AnalyzeOptions {
  handedness: Handedness;
  angle: CameraAngle;
  videoKind: VideoKind;
  /** Total camera roll correction in degrees (auto + manual). */
  rollDeg: number;
  displayMode: DisplayMode;
  phases?: PhaseTimes;
}
