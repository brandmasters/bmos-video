import { FILLERS } from './fillers.data';
import { HEARD_PAUSE, endsPhrase, norm, startsSentence, type TimedWord } from './text';

const always = new Set(FILLERS.flatMap(f => f.always));
const whenIsolated = new Set(FILLERS.flatMap(f => f.whenIsolated));
const sentenceStart = new Set(FILLERS.flatMap(f => f.sentenceStart));
const phrases = FILLERS.flatMap(f => f.phrases);

/** True when the words from..to (inclusive) are set off on both sides by punctuation, a pause, or the edge of a sentence. */
function isolated(words: TimedWord[], from: number, to: number): boolean {
  const before = words[from - 1], first = words[from]!, last = words[to]!, after = words[to + 1];
  const offBefore = !before || endsPhrase(before.text) || first.start - before.end >= HEARD_PAUSE;
  const offAfter = !after || endsPhrase(last.text) || after.start - last.end >= HEARD_PAUSE;
  return offBefore && offAfter;
}

/** For each word, true when it is a filler. */
export function markFillers(words: TimedWord[]): boolean[] {
  const out = words.map(() => false);
  const text = words.map(w => norm(w.text));
  for (let i = 0; i < words.length; i++) {
    const t = text[i]!;
    if (always.has(t)) out[i] = true;
    else if (whenIsolated.has(t) && isolated(words, i, i)) out[i] = true;
    else if (sentenceStart.has(t) && startsSentence(words, i) && words[i + 1]) out[i] = true;
    for (const phrase of phrases) {
      const to = i + phrase.length - 1;
      if (phrase.every((p, k) => text[i + k] === p) && isolated(words, i, to)) out.fill(true, i, to + 1);
    }
  }
  return out;
}
