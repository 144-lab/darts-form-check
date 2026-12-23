import {
  bboxCenter, combineContentBoxes, detectBlackBars, detectBlackBarsDarkRatio, isBlackout, isPersonSwitch, isWalkBy, poseBbox,
  roiInVideoSpace, type Roi,
} from '../engine/roi';
import { POSE, type FrameSample } from '../engine/types';
import { createEngine, detectEyes, detectPose } from './mediapipe';

export interface ScanOptions {
  startSec: number; endSec: number;
  roiPreset: Roi; // in black-bar-stripped space
  manualRoi?: Roi | null; // full-video space, overrides preset
  useFace: boolean; // load Face (front confirmed/selected)
  fps?: number;
  onProgress?: (pct: number) => void;
  signal?: { cancelled: boolean };
}
export interface ScanResult {
  frames: FrameSample[];
  contentBox: Roi;
  roi: Roi;
  delegate: 'GPU' | 'CPU';
  blackoutCount: number;
}

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function seekTo(video: HTMLVideoElement, t: number, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok: boolean) => { if (!done) { done = true; cleanup(); resolve(ok); } };
    const onSeeked = () => finish(true);
    const cleanup = () => video.removeEventListener('seeked', onSeeked);
    video.addEventListener('seeked', onSeeked);
    setTimeout(() => finish(false), timeoutMs);
    try { video.currentTime = t; } catch { finish(false); }
  });
}

function luminanceStats(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  w: number, h: number) {
  const data = ctx.getImageData(0, 0, w, h).data;
  const col = new Array(w).fill(0), row = new Array(h).fill(0);
  let sum = 0, sumSq = 0, n = 0;
  const step = 4;
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      col[x] += lum; row[y] += lum; sum += lum; sumSq += lum * lum; n++;
    }
  }
  const mean = sum / Math.max(1, n);
  const variance = sumSq / Math.max(1, n) - mean * mean;
  const rowMean = row.map((v, y) => (y % step === 0 ? v / Math.ceil(w / step) : NaN))
    .filter((v) => !Number.isNaN(v));
  // Two-pass: column means diluted by tall top/bottom bars (portrait
  // letterbox) can fall under threshold, so recompute them over content
  // rows only.
  const ySpan = detectBlackBars([255], rowMean);
  const yStart = Math.floor(ySpan.y0 * h), yEnd = Math.max(yStart + step, Math.ceil(ySpan.y1 * h));
  const colIn = new Array(w).fill(0); let rowsUsed = 0;
  for (let y = yStart; y < yEnd; y += step) {
    rowsUsed++;
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      colIn[x] += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
  }
  const colMean = colIn.map((v, x) => (x % step === 0 ? v / Math.max(1, rowsUsed) : NaN))
    .filter((v) => !Number.isNaN(v));
  // Dark-pixel ratios per sampled row/column: tolerant of small overlays
  // (LIVE badge / device UI) sitting on the black bars.
  const colDarkCount = new Array(w).fill(0), rowDarkCount = new Array(h).fill(0);
  const colSamples = new Array(w).fill(0), rowSamples = new Array(h).fill(0);
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const dark = lum < 24 ? 1 : 0;
      colDarkCount[x] += dark; colSamples[x]++;
      rowDarkCount[y] += dark; rowSamples[y]++;
    }
  }
  const rowDark = rowDarkCount.map((v, y) => (y % step === 0 ? v / Math.max(1, rowSamples[y]) : NaN))
    .filter((v) => !Number.isNaN(v));
  // Column dark ratio over content rows only (same two-pass reason as means).
  const colDarkIn = new Array(w).fill(0); let colRows = 0;
  for (let y = yStart; y < yEnd; y += step) {
    colRows++;
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (lum < 24) colDarkIn[x]++;
    }
  }
  const colDark = colDarkIn.map((v, x) => (x % step === 0 ? v / Math.max(1, colRows) : NaN))
    .filter((v) => !Number.isNaN(v));
  return { mean, variance, colMean, rowMean, colDark, rowDark };
}

/** Single-pass scan: serialized seeks inside [startSec,endSec] only. */
export async function scanVideo(video: HTMLVideoElement, opts: ScanOptions): Promise<ScanResult> {
  const fps = opts.fps ?? 12;
  const maxEdge = isIOS() ? 480 : 640;
  const numPoses = isIOS() ? 1 : 3;
  const engine = await createEngine(numPoses);
  if (opts.useFace) await engine.loadFace();

  const canvas: HTMLCanvasElement | OffscreenCanvas =
    typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(2, 2) : document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as
    CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

  const frames: FrameSample[] = [];
  let contentBox: Roi = { x0: 0, y0: 0, x1: 1, y1: 1 };
  let roi: Roi = opts.manualRoi ?? opts.roiPreset;
  let prevCenter: { x: number; y: number } | null = null;
  let prevBbox: Roi | null = null;
  let prevShoulderMid: { x: number; y: number } | null = null;
  let blackoutCount = 0;
  const duration = Math.max(0.1, opts.endSec - opts.startSec);
  const count = Math.max(2, Math.round(duration * fps));

  try {
    // Multi-frame black-bar detection inside the trim range, skipping
    // blackout frames, so a dark first frame cannot poison the ROI.
    contentBox = await sampleContentBoxMulti(video, opts.startSec, opts.endSec);
    roi = opts.manualRoi ?? roiInVideoSpace(opts.roiPreset, contentBox);
    for (let i = 0; i <= count; i++) {
      if (opts.signal?.cancelled) break;
      const t = opts.startSec + (duration * i) / count;
      const ok = await seekTo(video, t);
      opts.onProgress?.(Math.round((i / count) * 100));
      if (!ok || !video.videoWidth) {
        frames.push({ t, pose: null, excluded: true });
        continue;
      }
      const vw = video.videoWidth, vh = video.videoHeight;
      // Crop + downscale in one draw.
      const cropW = (roi.x1 - roi.x0) * vw, cropH = (roi.y1 - roi.y0) * vh;
      const scale = Math.min(1, maxEdge / Math.max(cropW, cropH));
      canvas.width = Math.max(2, Math.round(cropW * scale));
      canvas.height = Math.max(2, Math.round(cropH * scale));
      ctx.drawImage(video, roi.x0 * vw, roi.y0 * vh, cropW, cropH, 0, 0, canvas.width, canvas.height);
      const stats = luminanceStats(ctx, canvas.width, canvas.height);
      if (isBlackout(stats.mean, stats.variance)) {
        blackoutCount++;
        frames.push({ t, pose: null, excluded: true });
        continue;
      }
      const pose = detectPose(engine, canvas, roi, prevCenter);
      const eyes = opts.useFace ? detectEyes(engine, canvas, roi, canvas.width) : null;
      let excluded = false, personSwitch = false;
      if (pose) {
        const bbox = poseBbox(pose);
        if (prevBbox && isWalkBy(prevBbox, bbox, 1 / fps)) excluded = true;
        const shoulderMid = {
          x: (pose[POSE.leftShoulder].x + pose[POSE.rightShoulder].x) / 2,
          y: (pose[POSE.leftShoulder].y + pose[POSE.rightShoulder].y) / 2,
        };
        const shoulderW = Math.hypot(
          pose[POSE.leftShoulder].x - pose[POSE.rightShoulder].x,
          pose[POSE.leftShoulder].y - pose[POSE.rightShoulder].y);
        if (prevShoulderMid && isPersonSwitch(prevShoulderMid, shoulderMid, shoulderW)) personSwitch = true;
        if (!excluded) { prevCenter = bboxCenter(bbox); prevBbox = bbox; prevShoulderMid = shoulderMid; }
      }
      frames.push({ t, pose, eyes, faceValid: !!eyes, excluded, personSwitch });
    }
  } finally {
    engine.close();
    canvas.width = 0; canvas.height = 0;
  }
  return { frames, contentBox, roi, delegate: engine.delegate, blackoutCount };
}

/** Sample one frame and return the non-black content rect (both axes). */
export function sampleContentBox(video: HTMLVideoElement): Roi {
  const full: Roi = { x0: 0, y0: 0, x1: 1, y1: 1 };
  if (!video.videoWidth || !video.videoHeight) return full;
  const sw = 160, sh = Math.max(2, Math.round((160 * video.videoHeight) / video.videoWidth));
  const canvas = document.createElement('canvas');
  canvas.width = sw; canvas.height = sh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return full;
  try {
    ctx.drawImage(video, 0, 0, sw, sh);
    const stats = luminanceStats(ctx, sw, sh);
    if (isBlackout(stats.mean, stats.variance)) return full;
    return detectBlackBarsDarkRatio(stats.colDark, stats.rowDark);
  } catch { return full; } finally { canvas.width = 0; }
}

/**
 * Sample several representative frames (not just the head) and combine
 * their content boxes by median. Blackout frames are skipped; if every
 * sample is unusable, falls back to the full frame.
 */
export async function sampleContentBoxMulti(
  video: HTMLVideoElement, startSec: number, endSec: number,
): Promise<Roi> {
  const full: Roi = { x0: 0, y0: 0, x1: 1, y1: 1 };
  if (!video.videoWidth || !video.videoHeight) return full;
  const span = Math.max(0, endSec - startSec);
  const fracs = span > 1 ? [0.1, 0.3, 0.5, 0.7, 0.9] : [0.5];
  const boxes: Roi[] = [];
  for (const f of fracs) {
    const ok = await seekTo(video, startSec + span * f, 1200);
    if (!ok) continue;
    const box = sampleContentBox(video);
    // Full-frame result may be a blackout skip or genuinely no bars;
    // keep it only if it is the sole sample type (median handles mix).
    boxes.push(box);
  }
  if (!boxes.length) return full;
  const nonFull = boxes.filter((b) => !(b.x0 === 0 && b.y0 === 0 && b.x1 === 1 && b.y1 === 1));
  return combineContentBoxes(nonFull.length >= 2 ? nonFull : boxes);
}
