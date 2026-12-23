export const TRIM_MIN_SEC = 5;
export const TRIM_MAX_SEC = 15;
export const TRIM_DEFAULT_SEC = 10;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Interval width kept within 5–15s (or the whole video if shorter). */
export function clampTrimWidth(width: number, duration: number): number {
  if (duration <= TRIM_MIN_SEC) return Math.max(0, duration);
  return clamp(width, TRIM_MIN_SEC, Math.min(TRIM_MAX_SEC, duration));
}

/** Move start, sliding end so the current width is preserved. */
export function slideTrim(start: number, width: number, duration: number): [number, number] {
  const w = clampTrimWidth(width, duration);
  const s = clamp(start, 0, Math.max(0, duration - w));
  return [s, s + w];
}

/** Manual end adjustment: width stays within 5–15s and inside the video. */
export function adjustTrimEnd(start: number, end: number, duration: number): [number, number] {
  const maxEnd = Math.min(duration, start + TRIM_MAX_SEC);
  const minEnd = Math.min(maxEnd, start + Math.min(TRIM_MIN_SEC, duration));
  return [start, clamp(end, minEnd, maxEnd)];
}

/** Seconds of video covered by one full-width swipe. */
export function scrubSecondsPerWidth(duration: number): number {
  return clamp(duration / 4, TRIM_MAX_SEC, 120);
}
