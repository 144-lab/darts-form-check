import { FaceLandmarker, FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import type { EyePoints, Landmark } from '../engine/types';
import { inverseMapLandmarks, pickForeground, type Roi } from '../engine/roi';

export interface InferenceEngine {
  pose: PoseLandmarker;
  face: FaceLandmarker | null;
  delegate: 'GPU' | 'CPU';
  modelUsed: string;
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
export const HEAVY_URL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task';
/** Heavy (~30MB) exceeds Workers 25MiB, so fetch direct from official CDN
 *  (CORS: Access-Control-Allow-Origin: * verified) and Cache-API it.
 *  Opt-in only; any failure falls back to full. */
async function heavyBuffer(): Promise<Uint8Array | null> {
  try {
    const cache = await caches.open('darts-form-check-models-v1');
    let res = await cache.match(HEAVY_URL);
    if (!res) { res = await fetch(HEAVY_URL); if (!res.ok) return null; await cache.put(HEAVY_URL, res.clone()); }
    const buf = await res.arrayBuffer();
    return buf.byteLength > 20_000_000 ? new Uint8Array(buf) : null;
  } catch { return null; }
}

export async function createEngine(numPoses: number, accuracy: 'full' | 'heavy' = 'full'): Promise<InferenceEngine> {
  const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
  const POSE_MODEL = await poseModelPath();
  const heavy = accuracy === 'heavy' ? await heavyBuffer() : null;
  const modelUsed = heavy ? 'heavy' : (POSE_MODEL.includes('full') ? 'full' : 'lite');
  const base = (delegate: 'GPU' | 'CPU') => heavy
    ? { modelAssetBuffer: heavy, delegate } : { modelAssetPath: POSE_MODEL, delegate };
  let delegate: 'GPU' | 'CPU' = 'GPU';
  let pose: PoseLandmarker;
  try {
    pose = await PoseLandmarker.createFromOptions(fileset, {
      baseOptions: base('GPU'),
      runningMode: 'VIDEO', numPoses,
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    });
  } catch {
    delegate = 'CPU';
    pose = await PoseLandmarker.createFromOptions(fileset, {
      baseOptions: base('CPU'),
      runningMode: 'VIDEO', numPoses,
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    });
  }
  const engine: InferenceEngine = {
    pose, face: null, delegate, modelUsed,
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
  // Face centerline: PCA fit over midline points (glabella, nose bridge,
  // nose tip, philtrum, chin) - stable when one eye is occluded by hand/dart.
  const MIDLINE = [9, 168, 6, 197, 195, 5, 4, 1, 19, 94, 164, 0, 17, 18, 200, 199];
  const pts = MIDLINE.map((i) => lm[i]).filter(Boolean);
  const mx = pts.reduce((s, q) => s + q.x, 0) / pts.length;
  const my = pts.reduce((s, q) => s + q.y, 0) / pts.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (const q of pts) { sxx += (q.x - mx) ** 2; syy += (q.y - my) ** 2; sxy += (q.x - mx) * (q.y - my); }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  let dx = Math.cos(theta), dy = Math.sin(theta);
  if (dy < 0) { dx = -dx; dy = -dy; } // point downward
  const half = Math.max(0.02, Math.sqrt(Math.max(sxx, syy) / pts.length) * 2);
  const top = inv({ x: mx - dx * half, y: my - dy * half });
  const bottom = inv({ x: mx + dx * half, y: my + dy * half });
  // Roll = eye-line tilt implied by centerline (perpendicular), degrees.
  const rollDeg = Math.atan2(dx, dy) * 180 / Math.PI;
  return {
    faceLine: { top, bottom, rollDeg },
    left: inv(leftCrop), right: inv(rightCrop),
    distancePx: Math.hypot(rightCrop.x - leftCrop.x, rightCrop.y - leftCrop.y) * cropWidthPx,
    source: 'face',
  };
}
