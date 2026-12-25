import type { Project } from '@bmv/shared';

/** What part of the timeline is on screen, in pixels of the whole (zoomed) timeline. */
export interface View {
  /** Pixels per second. */
  pps: number;
  /** First visible pixel. */
  left: number;
  /** Visible width. */
  span: number;
  duration: number;
}

const MARGIN = 240;

/** True when a stretch of time is on screen (or close), so only that much is drawn. */
export const onScreen = (v: View, start: number, end: number) => end * v.pps >= v.left - MARGIN && start * v.pps <= v.left + v.span + MARGIN;

const RULER_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];

/** Seconds between ruler labels, so they sit at least ~72px apart. */
export const rulerStep = (pps: number) => RULER_STEPS.find(s => s * pps >= 72) ?? 3600;

/** Every place an edge may snap to: word boundaries, cut edges and splits. Sorted. */
export function snapPoints(p: Project): number[] {
  const points: number[] = [];
  for (const w of p.transcript?.words ?? []) points.push(w.start, w.end);
  for (const c of p.cuts) points.push(c.start, c.end);
  for (const s of p.splits ?? []) points.push(s);
  return points.sort((a, b) => a - b);
}

/** The nearest snap point within `reach` seconds, or null. The playhead is always a snap point too. */
export function snapTo(t: number, points: number[], playhead: number, reach: number): number | null {
  let lo = 0, hi = points.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (points[mid]! < t) lo = mid + 1; else hi = mid; }
  let best: number | null = null;
  for (const c of [points[lo - 1], points[lo], playhead]) {
    if (c !== undefined && Math.abs(c - t) <= reach && (best === null || Math.abs(c - t) < Math.abs(best - t))) best = c;
  }
  return best;
}
