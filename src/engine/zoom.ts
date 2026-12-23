import type { Roi } from './roi';

export const FULL_BOX: Roi = { x0: 0, y0: 0, x1: 1, y1: 1 };

/** Aspect ratio (w/h) of a relative crop box within a video of size vw×vh. */
export function cropAspect(box: Roi, vw: number, vh: number): number {
  const w = Math.max(0.01, box.x1 - box.x0) * vw;
  const h = Math.max(0.01, box.y1 - box.y0) * vh;
  return w / h;
}

/**
 * Inner stage geometry (percentages of the visible player box) that scales
 * the full video so `box` exactly fills the player. Children keep using
 * full-video relative coordinates; the stage transform does the cropping.
 */
export function stageGeometry(box: Roi) {
  const w = Math.max(0.01, box.x1 - box.x0);
  const h = Math.max(0.01, box.y1 - box.y0);
  return {
    widthPct: 100 / w,
    heightPct: 100 / h,
    leftPct: (-box.x0 / w) * 100,
    topPct: (-box.y0 / h) * 100,
  };
}

/** Map a full-video relative point to visible-player relative coords. */
export function mapToCrop(p: { x: number; y: number }, box: Roi) {
  return {
    x: (p.x - box.x0) / Math.max(0.01, box.x1 - box.x0),
    y: (p.y - box.y0) / Math.max(0.01, box.y1 - box.y0),
  };
}
