import { FaceLandmarker, FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import type { EyePoints, Landmark } from '../engine/types';
import { inverseMapLandmarks, pickForeground, type Roi } from '../engine/roi';

export interface InferenceEngine {
  pose: PoseLandmarker;
  face: FaceLandmarker | null;
  delegate: 'GPU' | 'CPU';
  loadFace(): Promise<void>;
  close(): void;
}

const WASM_PATH = '/wasm';
const POSE_MODEL_LITE = '/models/pose_landmarker_lite.task';
const POSE_MODEL_FULL = '/models/pose_landmarker_full.task';

/** Prefer the full model when the binary is deployed; lite otherwise. */
async function poseModelPath(): Promise<string> {
  try {
    const r = await fetch(POSE_MODEL_FULL, { method: 'HEAD' });
    if (r.ok) return POSE_MODEL_FULL;
  } catch { /* offline / not deployed */ }
  return POSE_MODEL_LITE;
}
const FACE_MODEL = '/models/face_landmarker.task';

export async function createEngine(numPoses: number): Promise<InferenceEngine> {
  const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
  const POSE_MODEL = await poseModelPath();
  let delegate: 'GPU' | 'CPU' = 'GPU';
  let pose: PoseLandmarker;
  try {
    pose = await PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: POSE_MODEL, delegate: 'GPU' },
      runningMode: 'VIDEO', numPoses,
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    });
  } catch {
    delegate = 'CPU';
    pose = await PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: POSE_MODEL, delegate: 'CPU' },
      runningMode: 'VIDEO', numPoses,
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    });
  }
  const engine: InferenceEngine = {
    pose, face: null, delegate,
    async loadFace() {
      if (engine.face) return;
      try {
        engine.face = await FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: FACE_MODEL, delegate },
          runningMode: 'VIDEO', numFaces: 1,
          minFaceDetectionConfidence: 0.5, minFacePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
        });
      } catch {
        engine.face = await FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: FACE_MODEL, delegate: 'CPU' },
          runningMode: 'VIDEO', numFaces: 1,
        });
      }
    },
    close() {
      try { engine.pose.close(); } catch { /* already closed */ }
      try { engine.face?.close(); } catch { /* already closed */ }
      engine.face = null;
    },
  };
  return engine;
}

// Face Landmarker indices: eye corners (inner/outer).
const FACE_EYE = { leftInner: 133, leftOuter: 33, rightInner: 362, rightOuter: 263 } as const;

export function detectPose(
  engine: InferenceEngine, canvas: HTMLCanvasElement | OffscreenCanvas,
  roi: Roi, prevCenter: { x: number; y: number } | null, timestampMs = 0,
): Landmark[] | null {
  const result = engine.pose.detectForVideo(canvas as never, timestampMs);
  // Pick the foreground thrower in ROI-crop coordinates: scoring after
  // inverse-mapping biased toward full-frame center (0.5,0.45), which for
  // a right-half ROI favoured audience members over the actual player.
  const candidates = (result.landmarks ?? []).map((lms) =>
    lms.map((l) => ({ x: l.x, y: l.y, z: l.z, visibility: l.visibility })));
  const prevCrop = prevCenter ? {
    x: (prevCenter.x - roi.x0) / Math.max(0.01, roi.x1 - roi.x0),
    y: (prevCenter.y - roi.y0) / Math.max(0.01, roi.y1 - roi.y0),
  } : null;
  const picked = pickForeground(candidates, prevCrop);
  return picked ? inverseMapLandmarks(picked, roi) : null;
}

export function detectEyes(
  engine: InferenceEngine, canvas: HTMLCanvasElement | OffscreenCanvas,
  roi: Roi, cropWidthPx: number, timestampMs = 0,
): EyePoints | null {
  if (!engine.face) return null;
  const result = engine.face.detectForVideo(canvas as never, timestampMs);
  const lm = result.faceLandmarks?.[0];
  if (!lm) return null;
  const mid = (a: number, b: number) => ({ x: (lm[a].x + lm[b].x) / 2, y: (lm[a].y + lm[b].y) / 2 });
  const leftCrop = mid(FACE_EYE.leftInner, FACE_EYE.leftOuter);
  const rightCrop = mid(FACE_EYE.rightInner, FACE_EYE.rightOuter);
  const inv = (p: { x: number; y: number }) => ({
    x: roi.x0 + p.x * (roi.x1 - roi.x0), y: roi.y0 + p.y * (roi.y1 - roi.y0),
  });
  return {
    left: inv(leftCrop), right: inv(rightCrop),
    distancePx: Math.hypot(rightCrop.x - leftCrop.x, rightCrop.y - leftCrop.y) * cropWidthPx,
    source: 'face',
  };
}
