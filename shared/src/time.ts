import type { Cut, Project, Word } from './model';

export interface Range { start: number; end: number }

/** Merge overlapping or touching ranges; drops empty ones. Returns a new sorted list. */
export function mergeRanges(ranges: Range[], epsilon = 0.001): Range[] {
  const sorted = ranges.filter(r => r.end - r.start > epsilon).map(r => ({ start: r.start, end: r.end })).sort((a, b) => a.start - b.start);
  const out: Range[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end + epsilon) last.end = Math.max(last.end, r.end);
    else out.push(r);
  }
  return out;
}

/** The removed stretches of source time, merged and clamped to the media. */
export function removedRanges(cuts: Cut[], duration: number): Range[] {
  return mergeRanges(cuts.map(c => ({ start: Math.max(0, c.start), end: Math.min(duration, c.end) })));
}

/** The kept stretches of source time, in order. This is what plays and what exports. */
export function keptRanges(cuts: Cut[], duration: number): Range[] {
  const removed = removedRanges(cuts, duration);
  const out: Range[] = [];
  let t = 0;
  for (const r of removed) {
    if (r.start > t) out.push({ start: t, end: r.start });
    t = Math.max(t, r.end);
  }
  if (duration > t) out.push({ start: t, end: duration });
  return out;
}

export function outputDuration(cuts: Cut[], duration: number): number {
  return keptRanges(cuts, duration).reduce((s, r) => s + (r.end - r.start), 0);
}

export function removedDuration(cuts: Cut[], duration: number): number {
  return removedRanges(cuts, duration).reduce((s, r) => s + (r.end - r.start), 0);
}

/** Source time to output time. A time inside a cut maps to the cut's start in output time. */
export function sourceToOut(t: number, cuts: Cut[], duration: number): number {
  let out = 0;
  for (const r of keptRanges(cuts, duration)) {
    if (t >= r.end) out += r.end - r.start;
    else { if (t > r.start) out += t - r.start; break; }
  }
  return out;
}

/** Output time to source time. */
export function outToSource(tOut: number, cuts: Cut[], duration: number): number {
  const kept = keptRanges(cuts, duration);
  let left = Math.max(0, tOut);
  for (const r of kept) {
    const len = r.end - r.start;
    if (left <= len) return r.start + left;
    left -= len;
  }
  const last = kept[kept.length - 1];
  return last ? last.end : 0;
}

/** If source time t is inside a removed range, the time playback should jump to; otherwise null. */
export function skipTarget(t: number, removed: Range[]): number | null {
  for (const r of removed) {
    if (t >= r.start - 0.0005 && t < r.end) return r.end;
    if (r.start > t) break;
  }
  return null;
}

export function isRemoved(start: number, end: number, removed: Range[]): boolean {
  const mid = (start + end) / 2;
  return removed.some(r => mid >= r.start && mid < r.end);
}

/** Ids of words whose middle falls in a removed range. */
export function removedWordIds(words: Word[], cuts: Cut[], duration: number): Set<string> {
  const removed = removedRanges(cuts, duration);
  const out = new Set<string>();
  for (const w of words) if (isRemoved(w.start, w.end, removed)) out.add(w.id);
  return out;
}

/** Index of the word being spoken at source time t (or the last one before it). -1 when before the first word. */
export function wordIndexAt(words: Word[], t: number): number {
  let lo = 0, hi = words.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid]!.start <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

export function projectDurations(p: Project): { source: number; out: number; removed: number } {
  const d = p.media?.duration ?? 0;
  return { source: d, out: outputDuration(p.cuts, d), removed: removedDuration(p.cuts, d) };
}

/** 252.4 → "4:12". Under an hour, minutes are not padded. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}
