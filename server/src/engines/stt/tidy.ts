import type { SttWord } from './types';

const MIN_WORD = 0.06;

/** The longest a word of this many letters is plausibly spoken for. */
const longest = (text: string): number => 0.35 + 0.09 * text.length;

/**
 * Whisper's word times are good but not clean: after a pause a word can start far too early,
 * a word can have no length, and the last word can have no end. This puts them in order.
 */
export function tidyWords(raw: { text: string; start: number | null; end: number | null }[], duration: number): SttWord[] {
  const out: SttWord[] = [];
  for (const r of raw) {
    const text = r.text.trim();
    // "[Music]", "(applause)", "[BLANK_AUDIO]" and notes are the model describing a sound, not words that were said.
    if (!text || r.start === null || /^[\[(][^\])]*[\])][.,]?$/.test(text) || /[♪♫]/.test(text)) continue;
    const prev = out[out.length - 1];
    // The model sometimes splits "full-time" into "full" and "-time", "6,000" into "6" and ",000", "0.2%" into three. Each is one word.
    if (prev && /^[-.,%:;!?]/u.test(text) && r.start - prev.end < 0.3) {
      prev.text += text;
      prev.end = round(Math.max(prev.end, Math.min(duration, r.end ?? prev.end)));
      continue;
    }
    let start = Math.max(r.start, prev?.start ?? 0);
    let end = Math.min(duration, r.end ?? start + longest(text));
    if (end - start > longest(text)) start = end - longest(text);
    if (end - start < MIN_WORD) {
      start = Math.max(prev?.end ?? 0, Math.min(start, end - MIN_WORD));
      end = Math.max(end, start + MIN_WORD);
    }
    if (prev && prev.end > start) prev.end = Math.max(prev.start + MIN_WORD / 2, start);
    out.push({ text, start: round(start), end: round(end) });
  }
  return out;
}

const round = (n: number): number => Math.round(n * 1000) / 1000;
