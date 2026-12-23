import type { Landmark, Point } from './types';
import { dist } from './geometry';

export interface Roi { x0: number; y0: number; x1: number; y1: number }
export interface RoiPreset { id: string; label: string; roi: Roi }

export const ROI_PRESETS: RoiPreset[] = [
  { id: 'dartslive-standard', label: 'DARTSLIVE標準右カメラ', roi: { x0: 0.50, y0: 0.00, x1: 1.00, y1: 0.82 } },
  { id: 'dartslive-portrait', label: 'DARTSLIVE縦録画用', roi: { x0: 0.43, y0: 0.00, x1: 0.93, y1: 0.82 } },
  { id: 'dartslive-narrow', label: 'DARTSLIVE狭め（背景除外強化）', roi: { x0: 0.58, y0: 0.02, x1: 0.92, y1: 0.82 } },
  { id: 'full', label: '全画面', roi: { x0: 0, y0: 0, x1: 1, y1: 1 } },
];

/** Detect black bars from column/row mean luminance (0..255). Returns content box. */
export function detectBlackBars(colMean: number[], rowMean: number[], threshold = 16): Roi {
  const span = (arr: number[]) => {
    let a = 0, b = arr.length - 1;
    while (a < arr.length && arr[a] < threshold) a++;
    while (b > a && arr[b] < threshold) b--;
    if (a >= arr.length) return [0, 1] as const;
    return [a / arr.length, (b + 1) / arr.length] as const;
  };
  let [x0, x1] = span(colMean);
  let [y0, y1] = span(rowMean);
  // Per-axis guard only: portrait letterboxed videos legitimately have a
  // content strip <40% of frame height, so a tall black bar must not
  // discard detection on the other axis (or itself). Only an implausibly
  // thin strip (<12%) is treated as a dark scene on that axis.
  // Abnormal size (implausibly thin strip on either axis, or tiny area):
  // fall back to the full frame rather than cropping to nonsense.
  if (x1 - x0 < 0.12 || y1 - y0 < 0.12 || (x1 - x0) * (y1 - y0) < 0.04) {
    return { x0: 0, y0: 0, x1: 1, y1: 1 };
  }
  return { x0, y0, x1, y1 };
}

/**
 * Black-bar detection from per-column/row dark-pixel ratios (0..1).
 * A row/column counts as bar when >=92% of its pixels are dark, so small
 * overlays on the bar (LIVE badge, device UI, timestamp) do not break it.
 */
export function detectBlackBarsDarkRatio(colDark: number[], rowDark: number[], ratio = 0.92): Roi {
  const span = (arr: number[]) => {
    let a = 0, b = arr.length - 1;
    while (a < arr.length && arr[a] >= ratio) a++;
    while (b > a && arr[b] >= ratio) b--;
    if (a >= arr.length) return [0, 1] as const;
    return [a / arr.length, (b + 1) / arr.length] as const;
  };
  const [x0, x1] = span(colDark);
  const [y0, y1] = span(rowDark);
  if (x1 - x0 < 0.12 || y1 - y0 < 0.12 || (x1 - x0) * (y1 - y0) < 0.04) {
    return { x0: 0, y0: 0, x1: 1, y1: 1 };
  }
  return { x0, y0, x1, y1 };
}

/** Combine content boxes from several sampled frames (median of each edge). */
export function combineContentBoxes(boxes: Roi[]): Roi {
  const full: Roi = { x0: 0, y0: 0, x1: 1, y1: 1 };
  const valid = boxes.filter((b) => b.x1 - b.x0 >= 0.12 && b.y1 - b.y0 >= 0.12);
  if (!valid.length) return full;
  const med = (vals: number[]) => {
    const v = [...vals].sort((a, b) => a - b);
    return v[Math.floor(v.length / 2)];
  };
  const box = {
    x0: med(valid.map((b) => b.x0)), y0: med(valid.map((b) => b.y0)),
    x1: med(valid.map((b) => b.x1)), y1: med(valid.map((b) => b.y1)),
  };
  if (box.x1 - box.x0 < 0.12 || box.y1 - box.y0 < 0.12) return full;
  return box;
}

/** Map a preset ROI (defined in black-bar-stripped space) to full-video space. */
export function roiInVideoSpace(preset: Roi, content: Roi): Roi {
  const w = content.x1 - content.x0, h = content.y1 - content.y0;
  return {
    x0: content.x0 + preset.x0 * w, x1: content.x0 + preset.x1 * w,
    y0: content.y0 + preset.y0 * h, y1: content.y0 + preset.y1 * h,
  };
}

/** Inverse-map a point from ROI-crop normalized coords to full-video coords. */
export function inverseMapPoint(p: Point, roi: Roi): Point {
  return { x: roi.x0 + p.x * (roi.x1 - roi.x0), y: roi.y0 + p.y * (roi.y1 - roi.y0) };
}
export function inverseMapLandmarks(lms: Landmark[], roi: Roi): Landmark[] {
  return lms.map((lm) => ({ ...lm, ...inverseMapPoint(lm, roi) }));
}

export interface PersonCandidate { pose: Landmark[] }
export function poseBbox(pose: Landmark[]): Roi {
  const xs = pose.map((p) => p.x), ys = pose.map((p) => p.y);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}
export function bboxArea(b: Roi) { return Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0); }
export function bboxCenter(b: Roi): Point { return { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }; }

/** Foreground thrower lock: area x center bias x proximity to previous center. */
export function scoreCandidate(pose: Landmark[], prevCenter: Point | null,
  center: Point = { x: 0.5, y: 0.45 }): number {
  const b = poseBbox(pose);
  const c = bboxCenter(b);
  const centerBias = 1 - Math.min(1, Math.hypot(c.x - center.x, c.y - center.y) * 1.4);
  const proximity = prevCenter ? 1 / (1 + dist(c, prevCenter) * 6) : 1;
  return bboxArea(b) * (0.35 + 0.65 * centerBias) * proximity;
}
export function pickForeground(candidates: Landmark[][], prevCenter: Point | null,
  center: Point = { x: 0.5, y: 0.45 }): Landmark[] | null {
  if (!candidates.length) return null;
  return candidates.reduce((best, c) =>
    scoreCandidate(c, prevCenter, center) > scoreCandidate(best, prevCenter, center) ? c : best);
}

/** Person-switch suspicion: shoulder-midpoint jump > 1.5x reference length. */
export function isPersonSwitch(prevMid: Point, mid: Point, referenceLength: number): boolean {
  return referenceLength > 0 && dist(prevMid, mid) > 1.5 * referenceLength;
}

/** Blackout / loading frame: very dark and low variance. */
export function isBlackout(meanLuminance: number, variance: number): boolean {
  return meanLuminance < 18 && variance < 120;
}

/** Walk-by frame: bbox suddenly expands or center moves very fast. */
export function isWalkBy(prev: Roi, cur: Roi, dtSec: number): boolean {
  if (dtSec <= 0) return false;
  const areaRatio = bboxArea(cur) / Math.max(1e-6, bboxArea(prev));
  const speed = dist(bboxCenter(prev), bboxCenter(cur)) / dtSec;
  return areaRatio > 1.9 || speed > 1.6;
}

export type RoiHandle = 'nw'|'n'|'ne'|'e'|'se'|'s'|'sw'|'w';
/** Resize ROI by dragging a handle by (dx,dy) in normalized coords. */
export function resizeRoi(roi: Roi, handle: RoiHandle, dx: number, dy: number, minSize = 0.08): Roi {
  let { x0, y0, x1, y1 } = roi;
  if (handle.includes('w')) x0 += dx;
  if (handle.includes('e')) x1 += dx;
  if (handle.includes('n')) y0 += dy;
  if (handle.includes('s')) y1 += dy;
  x0 = Math.max(0, Math.min(x0, 1 - minSize));
  y0 = Math.max(0, Math.min(y0, 1 - minSize));
  x1 = Math.min(1, Math.max(x1, minSize));
  y1 = Math.min(1, Math.max(y1, minSize));
  if (x1 - x0 < minSize) { if (handle.includes('w')) x0 = x1 - minSize; else x1 = x0 + minSize; }
  if (y1 - y0 < minSize) { if (handle.includes('n')) y0 = y1 - minSize; else y1 = y0 + minSize; }
  return { x0, y0, x1, y1 };
}
