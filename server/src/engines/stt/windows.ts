import type { SttWord } from './types';

/** Whisper hears 30 seconds at a time. Each window starts 25 seconds after the one before, so they share 5 seconds. */
export const WINDOW = 30;
export const STEP = 25;

/** Where each window starts and ends, in seconds, for sound this long. */
export function windowsOf(seconds: number): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  for (let start = 0; start === 0 || start + (WINDOW - STEP) < seconds; start += STEP) out.push({ start, end: Math.min(seconds, start + WINDOW) });
  return out;
}

const FRAME = 320; // 20 ms at 16 kHz
/** Quieter than this (about -46 dB) is not a voice. */
const VOICE_FLOOR = 0.005;

/** For every 20 ms of this stretch: is it loud enough to be a voice? Music and noise count too; silence and hiss do not. */
export function voicedFrames(samples: Float32Array): Uint8Array {
  const levels = new Float32Array(Math.floor(samples.length / FRAME));
  for (let f = 0; f < levels.length; f++) {
    let sum = 0;
    for (let k = f * FRAME; k < (f + 1) * FRAME; k++) sum += samples[k]! * samples[k]!;
    levels[f] = Math.sqrt(sum / FRAME);
  }
  if (!levels.length) return new Uint8Array(0);
  const loud = Float32Array.from(levels).sort()[Math.floor(levels.length * 0.95)]!;
  const floor = Math.max(VOICE_FLOOR, loud * 0.1);
  return Uint8Array.from(levels, l => (l > floor ? 1 : 0));
}

/** Seconds of this stretch that are loud enough to be a voice. */
export function voicedSeconds(samples: Float32Array, rate = 16000): number {
  return (voicedFrames(samples).reduce((n, v) => n + v, 0) * FRAME) / rate;
}

/** A voice this close to a word still belongs to that word (a breath, a drawn-out end). */
const NEAR_A_WORD = 0.5;
/**
 * This many seconds of voice with no words (so: a gap of 3.5 seconds between words, full of sound): the model missed
 * something. Seen on a real interview: a 3.7-second gap that was half a sentence.
 */
export const MISSED = 2.5;

/**
 * Seconds of voice between `from` and `to` that no word accounts for. The model sometimes stops writing half way
 * through a window, or skips a stretch; this is how that is noticed. (Music with no speech looks the same: it costs
 * a second hearing and nothing else.)
 */
export function unheard(words: SttWord[], voiced: Uint8Array, from = 0, to = Infinity, rate = 16000): number {
  const per = rate / FRAME;
  const covered = new Uint8Array(voiced.length);
  for (const w of words) covered.fill(1, Math.max(0, Math.floor((w.start - NEAR_A_WORD) * per)), Math.min(voiced.length, Math.ceil((w.end + NEAR_A_WORD) * per)));
  let n = 0;
  for (let f = Math.max(0, Math.floor(from * per)); f < Math.min(voiced.length, to * per); f++) if (voiced[f] && !covered[f]) n++;
  return n / per;
}

/**
 * The first stretch, in seconds, where the model wrote nothing although there is voice: before the first word,
 * between two words, or after the last. Null when the words account for the sound.
 */
export function firstHole(words: SttWord[], voiced: Uint8Array, length: number): { from: number; to: number; after: number } | null {
  for (let i = 0; i <= words.length; i++) {
    const from = i ? words[i - 1]!.end : 0, to = i < words.length ? words[i]!.start : length;
    if (to - from >= MISSED && unheard(words, voiced, from, to) >= MISSED) return { from, to, after: i };
  }
  return null;
}

/**
 * Joins the words of two windows that share a few seconds. The join is put in the widest gap between words
 * inside the shared stretch, so a word is never taken half from each side or twice.
 */
export function joinWindows(before: SttWord[], after: SttWord[], sharedFrom: number, sharedTo: number): SttWord[] {
  if (!before.length) return after;
  const edges = [sharedFrom, ...before.filter(w => w.end > sharedFrom && w.start < sharedTo).flatMap(w => [Math.max(sharedFrom, w.start), Math.min(sharedTo, w.end)]), sharedTo];
  let cut = (sharedFrom + sharedTo) / 2, widest = -1;
  for (let i = 0; i < edges.length; i += 2) {
    const gap = edges[i + 1]! - edges[i]!;
    // The very end of a window is where the model is least sure, so a gap there wins only if it is clearly wider.
    const weight = edges[i + 1]! >= sharedTo ? gap * 0.5 : gap;
    if (weight > widest) { widest = weight; cut = (edges[i]! + edges[i + 1]!) / 2; }
  }
  const mid = (w: SttWord) => (w.start + w.end) / 2;
  return [...before.filter(w => mid(w) < cut), ...after.filter(w => mid(w) >= cut)];
}

const plain = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Where a phrase of 1 to 12 words is said `times` or more in a row: [first word, words in the phrase, how many times]. */
function loopAt(words: SttWord[], times: number): [number, number, number] | null {
  const t = words.map(w => plain(w.text));
  for (let i = 0; i < t.length; i++) {
    for (let n = 1; n <= 12; n++) {
      let reps = 1;
      while (i + (reps + 1) * n <= t.length && t.slice(i, i + n).every((x, k) => x === t[i + reps * n + k])) reps++;
      // One word said over and over needs one more turn to count: "very, very, very good" is real speech.
      if (reps >= (n === 1 ? times + 1 : times)) return [i, n, reps];
    }
  }
  return null;
}

/** True when the model got stuck and wrote the same few words round and round ("I think, I think, I think, ..."). */
export const stuck = (words: SttWord[]): boolean => loopAt(words, 4) !== null;

/** Takes the rounds out of a stuck stretch, keeping the phrase once. A last resort, when hearing the window again did not help. */
export function unstick(words: SttWord[]): SttWord[] {
  let out = words;
  for (let at = loopAt(out, 4); at; at = loopAt(out, 4)) out = [...out.slice(0, at[0] + at[1]), ...out.slice(at[0] + at[1] * at[2])];
  return out;
}
