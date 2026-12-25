import type { Silence } from '@bmv/shared';
import type { TimedWord } from './text';

export const SILENCE_MIN = 0.6;

/** Pauses longer than `min` seconds: between words, before the first word and after the last one. */
export function findSilences(words: TimedWord[], duration: number, min = SILENCE_MIN): Silence[] {
  if (!words.length) return [];
  const edges = [0, ...words.flatMap(w => [w.start, w.end]), Math.max(duration, words[words.length - 1]!.end)];
  const out: Silence[] = [];
  for (let i = 0; i < edges.length; i += 2) {
    const start = edges[i]!, end = edges[i + 1]!;
    if (end - start > min) out.push({ id: `sil_${out.length + 1}`, start, end });
  }
  return out;
}
