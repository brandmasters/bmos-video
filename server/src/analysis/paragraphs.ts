import { endsSentence, type TimedWord } from './text';

export const PARAGRAPH_PAUSE = 1.2;
export const PARAGRAPH_SENTENCES = 4;

/** The paragraph number of each word. A new paragraph starts after a long pause, or after a few sentences. */
export function assignParagraphs(words: TimedWord[], pause = PARAGRAPH_PAUSE, maxSentences = PARAGRAPH_SENTENCES): number[] {
  let para = 0, sentences = 0;
  return words.map((w, i) => {
    const prev = words[i - 1];
    if (prev) {
      if (endsSentence(prev.text)) sentences += 1;
      if (w.start - prev.end > pause || (sentences >= maxSentences && endsSentence(prev.text))) { para += 1; sentences = 0; }
    }
    return para;
  });
}
