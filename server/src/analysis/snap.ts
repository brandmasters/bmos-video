import type { TimedWord } from './text';

/** How loud the sound is, measured `perSecond` times a second (RMS, 0..1). */
export interface Envelope { perSecond: number; levels: Float32Array }

/** A word edge is moved at most this far. */
export const SNAP_REACH = 0.08;
/** Words closer than this are spoken without a break: they get one shared edge, in the dip between them. */
const TOUCHING = 0.06;

/** The level under which a moment counts as a gap between words: well under speech, a little over the room's own noise. */
export function quietLevel(env: Envelope): number {
  const sorted = Float32Array.from(env.levels).sort();
  if (!sorted.length) return 0;
  const noise = sorted[Math.floor(sorted.length * 0.1)]!, speech = sorted[Math.floor(sorted.length * 0.9)]!;
  return Math.max(noise * 2, speech * 0.12);
}

/** How loud it is around time `t`, averaged over three measurements so one click does not decide. */
export function levelAt(env: Envelope, t: number): number {
  const i = Math.round(t * env.perSecond);
  let sum = 0, n = 0;
  for (let k = i - 1; k <= i + 1; k++) if (k >= 0 && k < env.levels.length) { sum += env.levels[k]!; n++; }
  return n ? sum / n : 0;
}

/**
 * The best place for an edge near `t`, looking no further than `from`..`to`:
 * `t` itself when it is already in a gap, else the nearest moment in a gap, else the quietest moment there is.
 */
function settle(env: Envelope, t: number, from: number, to: number, quiet: number, nearest: boolean): number {
  if (to <= from) return t;
  const step = 1 / env.perSecond;
  let best = t, bestLevel = Infinity, near: number | null = null;
  for (let x = from; x <= to + 1e-9; x += step) {
    const level = levelAt(env, x);
    if (level < bestLevel) { bestLevel = level; best = x; }
    if (level <= quiet && (near === null || Math.abs(x - t) < Math.abs(near - t))) near = x;
  }
  if (nearest && levelAt(env, t) <= quiet) return t;
  return nearest && near !== null ? near : best;
}

const round = (n: number): number => Math.round(n * 1000) / 1000;

/**
 * Speech-to-text times are good to about a tenth of a second, which is not good enough to cut on: a cut placed on them
 * can take the end off the word before or the start off the word after. This moves every word edge, by at most 80 ms,
 * to a quiet moment in the sound itself. Words spoken in one breath share the quietest moment between them.
 * Words keep their order and never overlap.
 */
export function snapWords<T extends TimedWord>(words: T[], env: Envelope, reach = SNAP_REACH): T[] {
  if (!words.length || !env.levels.length) return words;
  const quiet = quietLevel(env);
  const end = env.levels.length / env.perSecond;
  const mid = (w: TimedWord) => (w.start + w.end) / 2;
  const starts = words.map(w => w.start), ends = words.map(w => w.end);

  for (let i = 0; i <= words.length; i++) {
    const a = words[i - 1], b = words[i];
    if (a && b) {
      const lo = mid(a), hi = mid(b);
      if (b.start - a.end < TOUCHING) {
        const at = (a.end + b.start) / 2;
        const cut = settle(env, at, Math.max(lo, at - reach), Math.min(hi, at + reach), quiet, false);
        ends[i - 1] = cut; starts[i] = cut;
      } else {
        ends[i - 1] = settle(env, a.end, Math.max(lo, a.end - reach), Math.min(b.start, a.end + reach), quiet, true);
        starts[i] = settle(env, b.start, Math.max(ends[i - 1]!, b.start - reach), Math.min(hi, b.start + reach), quiet, true);
      }
    } else if (b) {
      starts[i] = settle(env, b.start, Math.max(0, b.start - reach), Math.min(mid(b), b.start + reach), quiet, true);
    } else if (a) {
      ends[i - 1] = settle(env, a.end, Math.max(mid(a), a.end - reach), Math.min(end, a.end + reach), quiet, true);
    }
  }
  let before = 0;
  return words.map((w, i) => {
    const start = round(Math.max(starts[i]!, before));
    before = round(Math.max(ends[i]!, start + 0.03));
    return { ...w, start, end: before };
  });
}
