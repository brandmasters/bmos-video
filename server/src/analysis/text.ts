/** A word as the speech-to-text engine heard it, before any marking. */
export interface TimedWord { text: string; start: number; end: number }

/** Lower case, letters and digits only, so "Simple." equals "simple". */
export const norm = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export const endsSentence = (text: string): boolean => /[.?!…]["')\]]?$/.test(text);

export const endsPhrase = (text: string): boolean => /[,;:.?!…—–-]["')\]]?$/.test(text);

/** A pause this long is heard as a break even when the engine wrote no punctuation. */
export const HEARD_PAUSE = 0.25;

/** A pause this long ends a sentence even without a full stop. */
export const SENTENCE_PAUSE = 0.9;

/** True when word i begins a sentence. */
export function startsSentence(words: TimedWord[], i: number): boolean {
  const prev = words[i - 1], word = words[i];
  if (!prev || !word) return i === 0;
  return endsSentence(prev.text) || word.start - prev.end >= SENTENCE_PAUSE;
}
